//! A controller cursor for the non-client area of our own WebView2 window.
//! No global mouse movement or input injection. Windows owns the hit targets.
use super::*;
use std::time::Instant;

const CLASS_NAME: PCWSTR = w!("AI4UCaptionPointer");
const KEY: COLORREF = COLORREF(0x00ff00ff);

#[derive(Clone, Copy)]
struct Press {
    hit: u32,
    dx: f64,
    dy: f64,
    moving: bool,
}

thread_local! {
    static DOT: Cell<HWND> = Cell::new(HWND::default());
    static PRESS: Cell<Option<Press>> = const { Cell::new(None) };
    static LAST: Cell<Option<(Instant, POINT)>> = const { Cell::new(None) };
}

pub fn dragging() -> bool {
    PRESS.get().is_some_and(|press| press.moving)
}

pub fn hide() {
    PRESS.set(None);
    LAST.set(None);
    if let Some(dot) = DOT.try_with(Cell::get).ok().filter(|d| !d.is_invalid()) {
        unsafe { let _ = ShowWindow(dot, SW_HIDE); }
    }
}

unsafe extern "system" fn cursor_proc(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    unsafe {
        match msg {
            WM_NCHITTEST => LRESULT(HTTRANSPARENT as isize),
            WM_PAINT => {
                let mut paint = PAINTSTRUCT::default();
                let dc = BeginPaint(hwnd, &mut paint);
                let mut rect = RECT::default();
                let _ = GetClientRect(hwnd, &mut rect);
                let size = rect.right;
                let brush = GetStockObject(DC_BRUSH);
                let old_brush = SelectObject(dc, brush);
                let old_pen = SelectObject(dc, GetStockObject(NULL_PEN));
                SetDCBrushColor(dc, KEY);
                FillRect(dc, &rect, HBRUSH(brush.0));
                let white = COLORREF(0x00ffffff);
                for (inset, color) in [(0, white), (1, COLORREF(0x00695c55)), (3, white), (4, KEY)] {
                    let i = (size * inset + 9) / 18;
                    SetDCBrushColor(dc, color);
                    let _ = Ellipse(dc, i, i, size - i, size - i);
                }
                SelectObject(dc, old_pen);
                SelectObject(dc, old_brush);
                let _ = EndPaint(hwnd, &paint);
                LRESULT(0)
            }
            _ => DefWindowProcW(hwnd, msg, w, l),
        }
    }
}

// Owned, click-through, never activated or made system-wide topmost.
fn draw(owner: HWND, pt: POINT, dpi: u32) -> windows::core::Result<()> {
    unsafe {
        let mut dot = DOT.get();
        if dot.is_invalid() {
            let instance = HINSTANCE(GetModuleHandleW(None)?.0);
            let class = WNDCLASSW {
                lpfnWndProc: Some(cursor_proc),
                lpszClassName: CLASS_NAME,
                hInstance: instance,
                ..Default::default()
            };
            RegisterClassW(&class);
            dot = CreateWindowExW(
                WS_EX_LAYERED | WS_EX_TOOLWINDOW | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE,
                CLASS_NAME, PCWSTR::null(), WS_POPUP, 0, 0, 1, 1,
                Some(owner), None, Some(instance), None,
            )?;
            SetLayeredWindowAttributes(dot, KEY, 255, LWA_COLORKEY)?;
            DOT.set(dot);
        }
        let side = (18 * dpi as i32 + 48) / 96;
        SetWindowPos(dot, Some(HWND_TOP), pt.x - side / 2, pt.y - side / 2, side, side,
            SWP_NOACTIVATE | SWP_SHOWWINDOW)?;
        let _ = UpdateWindow(dot);
        Ok(())
    }
}

fn info(hwnd: HWND) -> Option<WINDOWINFO> {
    let mut wi = WINDOWINFO { cbSize: size_of::<WINDOWINFO>() as _, ..Default::default() };
    unsafe { GetWindowInfo(hwnd, &mut wi).ok()?; }
    Some(wi)
}

fn point(wi: &WINDOWINFO, x: f64, y: f64, dpi: u32) -> POINT {
    let c = wi.rcClient;
    let width = (c.right - c.left).max(1);
    // WebView coordinates stop at the client edge. Exclude the resize rim.
    let caption = unsafe { GetSystemMetricsForDpi(SM_CYCAPTION, dpi) };
    let height = caption.min(c.top - wi.rcWindow.top).max(4);
    POINT {
        x: c.left + ((width - 1) as f64 * x).round() as i32,
        y: c.top - 2 - ((height - 4) as f64 * y).round() as i32,
    }
}

fn hit(hwnd: HWND, pt: POINT) -> u32 {
    // DWM can report HTCAPTION for a synthetic non-client hit test even
    // over a button. Use the actual rectangles Windows exposes to accessibility.
    let mut bar = TITLEBARINFOEX { cbSize: size_of::<TITLEBARINFOEX>() as _, ..Default::default() };
    unsafe {
        SendMessageW(hwnd, WM_GETTITLEBARINFOEX, None,
            Some(LPARAM((&mut bar as *mut TITLEBARINFOEX) as isize)));
    }
    for (index, part) in [(2, HTMINBUTTON), (3, HTMAXBUTTON), (5, HTCLOSE)] {
        let r = bar.rgrect[index];
        if (r.left..r.right).contains(&pt.x) && (r.top..r.bottom).contains(&pt.y) {
            // STATE_SYSTEM_UNAVAILABLE | INVISIBLE | OFFSCREEN.
            return if bar.rgstate[index] & 0x18001 == 0 { part } else { 0 };
        }
    }
    let packed = (pt.x as u16 as u32) | ((pt.y as u16 as u32) << 16);
    unsafe { SendMessageW(hwnd, WM_NCHITTEST, None, Some(LPARAM(packed as isize))).0 as u32 }
}

fn move_window(hwnd: HWND, press: &mut Press, x: f64, dpi: u32) {
    unsafe {
        let first = !press.moving;
        if first && press.dx.hypot(press.dy) < 4.0 * dpi as f64 / 96.0 { return; }
        press.moving = true;
        LAST.set(None);
        let Some(before) = info(hwnd) else { return };
        let restore = IsZoomed(hwnd).as_bool();
        if restore { let _ = ShowWindow(hwnd, SW_RESTORE); }
        let Some(after) = info(hwnd) else { return };
        let r = after.rcWindow;
        let mut monitor = MONITORINFO { cbSize: size_of::<MONITORINFO>() as _, ..Default::default() };
        if !GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), &mut monitor).as_bool() {
            return;
        }
        let area = monitor.rcWork;
        let width = r.right - r.left;
        let grip = (100 * dpi as i32 / 96).min(width);
        let offset = if restore { ((before.rcWindow.right - before.rcWindow.left - width) as f64 * x) as i32 } else { 0 };
        let left = (before.rcWindow.left + offset + press.dx.round() as i32)
            .clamp(area.left - width + grip, area.right - grip);
        let top = (before.rcWindow.top + press.dy.round() as i32)
            .clamp(area.top, (area.bottom - (60 * dpi as i32 / 96)).max(area.top));
        press.dx -= press.dx.round();
        press.dy -= press.dy.round();
        let _ = SetWindowPos(hwnd, None, left, top, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
    }
}

fn activate(hwnd: HWND, part: u32, pt: POINT, dpi: u32) {
    let command = match part {
        HTMINBUTTON => SC_MINIMIZE,
        HTCLOSE => SC_CLOSE,
        HTMAXBUTTON | HTCAPTION => {
            if part == HTCAPTION {
                let limit = (5 * dpi / 96) as i32;
                if !LAST.get().is_some_and(|(time, old)| time.elapsed().as_millis() <= 450 &&
                    (pt.x - old.x).abs() <= limit && (pt.y - old.y).abs() <= limit) {
                    LAST.set(Some((Instant::now(), pt)));
                    return;
                }
            }
            if unsafe { IsZoomed(hwnd) }.as_bool() { SC_RESTORE } else { SC_MAXIMIZE }
        }
        _ => return,
    };
    hide();
    // SC_CLOSE goes through the existing WM_CLOSE save/acknowledgement path.
    unsafe { let _ = PostMessageW(Some(hwnd), WM_SYSCOMMAND, WPARAM(command as usize), LPARAM(0)); }
}

pub fn handle(hwnd: HWND, data: &Value) {
    let phase = data["phase"].as_str().unwrap_or("");
    if phase == "hide" || unsafe { GetForegroundWindow() != hwnd || IsIconic(hwnd).as_bool() } {
        hide();
        return;
    }
    let (Some(x), Some(y)) = (data["x"].as_f64(), data["y"].as_f64()) else { return };
    if !(0.0..=1.0).contains(&x) || !(0.0..=1.0).contains(&y) { hide(); return; }
    let dpi = unsafe { GetDpiForWindow(hwnd) }.max(96);
    if phase == "drag" {
        let Some(mut press) = PRESS.get() else { return };
        if press.hit == HTCAPTION {
            let delta = |key: &str| data[key].as_f64().unwrap_or(0.0).clamp(-40.0, 40.0) * dpi as f64 / 96.0;
            press.dx += delta("dx");
            press.dy += delta("dy");
            move_window(hwnd, &mut press, x, dpi);
            PRESS.set(Some(press));
        } else if data["dx"].as_f64().unwrap_or(0.0).hypot(data["dy"].as_f64().unwrap_or(0.0)) > 1.0 {
            PRESS.set(None);
        }
    }
    let Some(wi) = info(hwnd) else { return };
    let pt = point(&wi, x, y, dpi);
    if draw(hwnd, pt, dpi).is_err() { hide(); return; }
    match phase {
        "down" => PRESS.set(Some(Press { hit: hit(hwnd, pt), dx: 0.0, dy: 0.0, moving: false })),
        "up" => {
            if let Some(press) = PRESS.take() {
                if !press.moving && press.hit == hit(hwnd, pt) { activate(hwnd, press.hit, pt, dpi); }
            }
        }
        _ => {}
    }
}
