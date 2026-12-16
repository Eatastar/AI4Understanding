
use service::Service;
use std::{
    cell::{Cell, RefCell},
    fs,
    os::windows::fs::OpenOptionsExt,
    path::{Path, PathBuf},
    sync::mpsc,
};
use webview2_com::{Microsoft::Web::WebView2::Win32::*, *};
use windows::{
    Win32::{
        Foundation::*,
        Graphics::Gdi::*,
        System::{Com::*, LibraryLoader::GetModuleHandleW},
        UI::{HiDpi::*, WindowsAndMessaging::*},
    },
    core::{HSTRING, Interface, PCWSTR, PWSTR, w},
};

const REPLY: u32 = WM_APP + 20;
const LOST: u32 = WM_APP + 21;
const SAVED: u32 = WM_APP + 22;
const FAILED: u32 = WM_APP + 23;
const TITLE: PCWSTR = w!("AI4Understanding · Rust Native");
const CLASS: PCWSTR = w!("AI4URustNative");

thread_local! {
    static CONTROL: RefCell<Option<ICoreWebView2Controller>> = const {RefCell::new(None)};
    static HELPER: RefCell<Option<Service>> = const {RefCell::new(None)};
    static READY: Cell<bool> = const {Cell::new(false)};
    static SAVING: Cell<bool> = const {Cell::new(false)};
}

fn controller() -> Option<ICoreWebView2Controller> {
    CONTROL.with_borrow(Clone::clone)
}
fn view() -> Option<ICoreWebView2> {
    unsafe { controller()?.CoreWebView2().ok() }
}
fn resize(hwnd: HWND) {
    if let Some(c) = controller() {
        unsafe {
            let mut rect = RECT::default();
            if GetClientRect(hwnd, &mut rect).is_ok() && rect.right > 0 && rect.bottom > 0 {
                let _ = c.SetBounds(rect);
            }
        }
    }
}
fn post(hwnd: HWND, msg: u32) {
    unsafe {
        let _ = PostMessageW(Some(hwnd), msg, WPARAM(0), LPARAM(0));
    }
}

fn notify_failure(hwnd: HWND) {
    if !SAVING.replace(false) {
        return;
    }
    unsafe {
        let _ = KillTimer(Some(hwnd), 1);
        if let Some(v) = view() {
            let _ = v.PostWebMessageAsString(w!("cancel"));
        }
        if MessageBoxW(
            Some(hwnd),
            &HSTRING::from(desktop::warning(false)),
            TITLE,
            MB_YESNO | MB_DEFBUTTON2 | MB_ICONWARNING,
        ) == IDYES
        {
            let _ = DestroyWindow(hwnd);
        }
    }
}

unsafe extern "system" fn window(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    unsafe {
        match msg {
            WM_SIZE => resize(hwnd),
            WM_SETFOCUS => {
                if let Some(c) = controller() {
                    let _ = c.MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
                }
            }
            WM_MOVE => {
                if let Some(c) = controller() {
                    let _ = c.NotifyParentWindowPositionChanged();
                }
            }
            WM_DPICHANGED if l.0 != 0 => {
                let r = *(l.0 as *const RECT);
                let _ = SetWindowPos(
                    hwnd,
                    None,
                    r.left,
                    r.top,
                    r.right - r.left,
                    r.bottom - r.top,
                    SWP_NOZORDER | SWP_NOACTIVATE,
                );
            }
            WM_ACTIVATEAPP if w.0 == 0 => {
                caption::hide();
                HELPER.with_borrow(|s| { if let Some(host) = s { host.stop_dictation(None, true); } });
            }
            WM_NCMOUSEMOVE if caption::dragging() => return DefWindowProcW(hwnd, msg, w, l),
            WM_NCMOUSEMOVE | WM_NCLBUTTONDOWN | WM_CANCELMODE => {
                caption::hide();
                return DefWindowProcW(hwnd, msg, w, l);
            }
            WM_CLOSE => {
                caption::hide();
                HELPER.with_borrow(|s| { if let Some(host) = s { host.stop_dictation(None, true); } });
                if !READY.get() {
                    let _ = DestroyWindow(hwnd);
                } else if !SAVING.replace(true) {
                    SetTimer(Some(hwnd), 1, 30000, None);
                    if view().is_none_or(|v| v.PostWebMessageAsString(w!("close")).is_err()) {
                        post(hwnd, FAILED);
                    }
                }
            }
            SAVED if SAVING.get() => {
                let _ = KillTimer(Some(hwnd), 1);
                let _ = DestroyWindow(hwnd);
            }
            FAILED => notify_failure(hwnd),
            WM_TIMER if w.0 == 1 => notify_failure(hwnd),
            REPLY => {
                while let Some(reply) = HELPER.with_borrow(|s| s.as_ref()?.replies.try_recv().ok())
                {
                    if let Some(v) = view() {
                        let _ = v.PostWebMessageAsJson(&HSTRING::from(reply));
                    }
                }
            }
            LOST if HELPER.with_borrow(Option::is_some) => {
                if let Some(v) = view() {
                    let _ = v.Stop();
                }
                MessageBoxW(
                    Some(hwnd),
                    &HSTRING::from(desktop::warning(true)),
                    TITLE,
                    MB_ICONERROR,
                );
                let _ = DestroyWindow(hwnd);
            }
            WM_DESTROY => PostQuitMessage(0),
            _ => return DefWindowProcW(hwnd, msg, w, l),
        }
        LRESULT(0)
    }
}

fn create_view(hwnd: HWND, data: &Path) -> LabResult<ICoreWebView2Controller> {
    let folder = HSTRING::from(data.as_os_str());
    let (tx, rx) = mpsc::channel();
    CreateCoreWebView2EnvironmentCompletedHandler::wait_for_async_operation(
        Box::new(move |handler| unsafe {
            let options: ICoreWebView2EnvironmentOptions = CoreWebView2EnvironmentOptions::default().into();
            options.SetLanguage(&HSTRING::from(desktop::locale()))
                .map_err(webview2_com::Error::WindowsError)?;
            CreateCoreWebView2EnvironmentWithOptions(PCWSTR::null(), &folder, &options, &handler)
                .map_err(webview2_com::Error::WindowsError)
        }),
        Box::new(move |hr, env| {
            hr?;
            let _ = tx.send(env);
            Ok(())
        }),
    )?;
    let env = rx.recv()?.ok_or("找不到 WebView2 Runtime。")?;
    let (tx, rx) = mpsc::channel();
    CreateCoreWebView2ControllerCompletedHandler::wait_for_async_operation(
        Box::new(move |handler| unsafe {
            env.CreateCoreWebView2Controller(hwnd, &handler)
                .map_err(webview2_com::Error::WindowsError)
        }),
        Box::new(move |hr, c| {
            hr?;
            let _ = tx.send(c);
            Ok(())
        }),
    )?;
    Ok(rx.recv()?.ok_or("无法创建阅读窗口。")?)
}

fn file_path(args: &ICoreWebView2WebMessageReceivedEventArgs) -> windows::core::Result<String> {
    unsafe {
        let objects = args
            .cast::<ICoreWebView2WebMessageReceivedEventArgs2>()?
            .AdditionalObjects()?;
        let file = objects.GetValueAtIndex(0)?.cast::<ICoreWebView2File>()?;
        let mut p = PWSTR::null();
        file.Path(&mut p)?;
        Ok(CoTaskMemPWSTR::from(p).to_string())
    }
}
fn receive(
    hwnd: HWND,
    sender: ICoreWebView2,
    args: ICoreWebView2WebMessageReceivedEventArgs,
) -> windows::core::Result<()> {
    let mut source = PWSTR::null();
    unsafe {
        args.Source(&mut source)?;
    }
    if CoTaskMemPWSTR::from(source).to_string() != origin() {
        return Ok(());
    }
    let mut raw = PWSTR::null();
    unsafe {
        args.WebMessageAsJson(&mut raw)?;
    }
    let raw = CoTaskMemPWSTR::from(raw).to_string();
    if raw.len() > 1024 {
        return Ok(());
    }
    let Ok(data) = serde_json::from_str::<Value>(&raw) else {
        return Ok(());
    };
    match data["cmd"].as_str() {
        Some("ready") => READY.set(true),
        Some("saved") => post(hwnd, SAVED),
        Some("failed") => post(hwnd, FAILED),
        Some("capture") => desktop::capture(&sender, &data)?,
        Some("padCaption") if READY.get() && !SAVING.get() => caption::handle(hwnd, &data),
        Some("voiceTyping") => {
            let (Some(id), Some(action)) = (data["id"].as_u64(), data["action"].as_str()) else {
                return Ok(());
            };
            let accepted = HELPER.with_borrow_mut(|helper| {
                let Some(host) = helper.as_mut() else { return false; };
                match action {
                    "start" if READY.get() && !SAVING.get() && unsafe { GetForegroundWindow() == hwnd } =>
                        host.start_dictation(id, data["online"].as_bool() == Some(true), data["choice"].clone()),
                    "stop" | "cancel" => { host.stop_dictation(Some(id), action == "cancel"); true }
                    _ => false,
                }
            });
            if !accepted {
                let reply = json!({"id":id, "voiceTyping":{"state":"unavailable"}});
                unsafe { sender.PostWebMessageAsJson(&HSTRING::from(reply.to_string()))?; }
            }
        }
        Some("theme") => desktop::theme(&sender, &data),
        Some("locale") => desktop::set_locale(data["locale"].as_str().unwrap_or("")),
        Some("bind") => {
            let Some(id) = data["id"].as_u64() else {
                return Ok(());
            };
            let sent = grant(&data, file_path(&args).ok()).is_some_and(|request| {
                HELPER.with_borrow_mut(|p| p.as_mut().is_some_and(|s| s.bind(&request)))
            });
            if !sent {
                let response = json!({"id":id, "token":null});
                unsafe {
                    sender.PostWebMessageAsJson(&HSTRING::from(response.to_string()))?;
                }
            }
        }
        _ => {}
    }
    Ok(())
}

fn connect(hwnd: HWND, v: &ICoreWebView2, ticket: &str) -> LabResult<()> {
    let url = format!("{}open#{}", origin(), ticket);
    let launch = url.clone();
    unsafe {
        let settings = v.Settings()?;
        settings.SetAreDevToolsEnabled(false)?;
        settings.SetIsStatusBarEnabled(false)?;
        settings.SetAreHostObjectsAllowed(false)?;
        if let Ok(s) = settings.cast::<ICoreWebView2Settings3>() {
            s.SetAreBrowserAcceleratorKeysEnabled(false)?;
        }
        let mut token = 0;
        v.add_NavigationStarting(
            &NavigationStartingEventHandler::create(Box::new(move |_, args| {
                if let Some(a) = args {
                    let mut uri = PWSTR::null();
                    a.Uri(&mut uri)?;
                    let dest = CoTaskMemPWSTR::from(uri).to_string();
                    if !allowed(&dest, &launch) || READY.get() {
                        a.SetCancel(true)?;
                    }
                }
                Ok(())
            })),
            &mut token,
        )?;
        v.add_NewWindowRequested(
            &NewWindowRequestedEventHandler::create(Box::new(move |_, args| {
                if let Some(a) = args {
                    a.SetHandled(true)?;
                    let mut gesture = windows::core::BOOL::default();
                    a.IsUserInitiated(&mut gesture)?;
                    if READY.get() && gesture.as_bool() {
                        let mut uri = PWSTR::null();
                        a.Uri(&mut uri)?;
                        desktop::open_link(hwnd, &CoTaskMemPWSTR::from(uri).to_string());
                    }
                }
                Ok(())
            })),
            &mut token,
        )?;
        v.add_WindowCloseRequested(
            &WindowCloseRequestedEventHandler::create(Box::new(move |_, _| {
                post(hwnd, WM_CLOSE);
                Ok(())
            })),
            &mut token,
        )?;
        v.add_WebMessageReceived(
            &WebMessageReceivedEventHandler::create(Box::new(move |sender, args| {
                if let (Some(sender), Some(args)) = (sender, args) {
                    receive(hwnd, sender, args)?;
                }
                Ok(())
            })),
            &mut token,
        )?;
        v.Navigate(&HSTRING::from(url))?;
    }
    Ok(())
}

fn run() -> LabResult<()> {
    let base = env::current_exe()?
        .parent()
        .ok_or("找不到程序文件夹。")?
        .to_owned();
    let profile = PathBuf::from(
        env::var_os("AI4U_LAB_TEST_ROOT")
            .or_else(|| env::var_os("LOCALAPPDATA"))
            .ok_or("找不到本机用户目录。")?,
    )
    .join("AI4U-Rust-Native");
    if !profile.is_absolute() {
        return Err("无效的配置目录。".into());
    }
    fs::create_dir_all(&profile)?;
    unsafe {
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()?;
        let instance = HINSTANCE(GetModuleHandleW(None)?.0);
        let icon = LoadImageW(
            None,
            &HSTRING::from(base.join("AI4U.ico").as_os_str()),
            IMAGE_ICON,
            32,
            32,
            LR_LOADFROMFILE,
        )
        .unwrap_or_default();
        let class = WNDCLASSW {
            lpfnWndProc: Some(window),
            hInstance: instance,
            hIcon: HICON(icon.0),
            hCursor: LoadCursorW(None, IDC_ARROW)?,
            hbrBackground: GetSysColorBrush(COLOR_WINDOW),
            lpszClassName: CLASS,
            ..Default::default()
        };
        if RegisterClassW(&class) == 0 {
            return Err(windows::core::Error::from_thread().into());
        }
        let scale = GetDpiForSystem() as i32;
        let hwnd = CreateWindowExW(
            WINDOW_EX_STYLE::default(),
            CLASS,
            TITLE,
            WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN,
            CW_USEDEFAULT,
            CW_USEDEFAULT,
            (1240 * scale / 96).min(GetSystemMetrics(SM_CXSCREEN) * 9 / 10),
            (830 * scale / 96).min(GetSystemMetrics(SM_CYSCREEN) * 9 / 10),
            None,
            None,
            Some(instance),
            None,
        )?;
        let _lock = fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(false)
            .share_mode(0)
            .open(profile.join("instance.lock"))
            .map_err(|_| "实验版已在运行，或无法打开实验版配置目录。")?;
        let mut server = Service::start(hwnd, &base, &profile)?;
        // WebView2 reads the system menu language once when the environment is created.
        let language_path = profile.join("WebView").join("ai4u-language");
        let saved_language = fs::read_to_string(&language_path).unwrap_or_default();
        desktop::set_locale(&saved_language);
        let c = create_view(hwnd, &profile.join("WebView"))?;
        let ticket = server.ticket()?;
        HELPER.replace(Some(server));
        CONTROL.replace(Some(c.clone()));
        resize(hwnd);
        connect(hwnd, &c.CoreWebView2()?, &ticket)?;
        c.SetIsVisible(true)?;
        let _ = ShowWindow(hwnd, SW_SHOW);
        let mut msg = MSG::default();
        while GetMessageW(&mut msg, None, 0, 0).0 > 0 {
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        if READY.get() && saved_language != desktop::locale() {
            let _ = fs::write(language_path, desktop::locale());
        }
        let _ = c.Close();
        CONTROL.take();
        HELPER.take();
    }
    Ok(())
}
fn main() {
    let result = run();
    CONTROL.take();
    HELPER.take();
    if let Err(e) = result {
        let msg = HSTRING::from(format!(
            "实验版启动失败。\n{e}\n请确认已完整解压，并安装了 Microsoft Edge WebView2 运行时。"
        ));
        unsafe {
            MessageBoxW(None, &msg, TITLE, MB_ICONERROR);
        }
        std::process::exit(1);
    }
}
