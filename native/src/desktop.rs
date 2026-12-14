//! Native operations for the trusted, top-level reader only.
#[cfg(windows)]
use super::controller;
use serde_json::{Value, json};
use std::cell::Cell;
#[cfg(windows)]
use webview2_com::{CallDevToolsProtocolMethodCompletedHandler, Microsoft::Web::WebView2::Win32::*};
#[cfg(windows)]
use windows::{
    Win32::{Foundation::HWND, UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL}},
    core::{HSTRING, Interface, PCWSTR, w},
};

thread_local! {
    static LANGUAGE: Cell<&'static str> = const { Cell::new("zh-CN") };
}

pub fn locale() -> &'static str {
    LANGUAGE.get()
}

pub fn set_locale(code: &str) {
    if let Some(lang) = ["zh-CN", "zh-TW", "en", "es", "ja", "de", "fr", "ar"]
        .into_iter().find(|lang| *lang == code) {
        LANGUAGE.set(lang);
    }
}

// These two warnings also have to work when the renderer or local service stops.
pub fn warning(service_lost: bool) -> &'static str {
    let (save, lost) = match locale() {
        "zh-CN" => ("尚未确认保存。退出可能丢失未保存的内容。仍要退出吗？选择“否”可回到阅读器。", "本地服务已停止。请重新打开阅读器，检查最后一次保存。"),
        "zh-TW" => ("尚未確認儲存。結束可能會遺失未儲存的內容。仍要結束嗎？選「否」可返回閱讀器。", "本機服務已停止。請重新開啟閱讀器，檢查上次儲存的內容。"),
        "es" => ("No se ha confirmado el guardado. Podrías perder los cambios. ¿Salir de todos modos?", "El servicio local se ha detenido. Vuelve a abrir el lector y comprueba los últimos cambios guardados."),
        "de" => ("Das Speichern wurde nicht bestätigt. Änderungen können verloren gehen. Trotzdem beenden?", "Der lokale Dienst wurde beendet. Bitte öffne die App erneut und prüfe den letzten Speicherstand."),
        "ja" => ("保存を確認できません。未保存の変更が失われる可能性があります。終了しますか？", "ローカルサービスが停止しました。アプリを再起動して、最後の保存内容を確認してください。"),
        "fr" => ("Enregistrement non confirmé. Vous risquez de perdre vos modifications. Quitter quand même ?", "Le service local s’est arrêté. Rouvrez le lecteur et vérifiez la dernière sauvegarde."),
        "ar" => ("لم يتم تأكيد الحفظ. قد تفقد التغييرات غير المحفوظة. هل تريد الخروج على أي حال؟", "توقفت الخدمة المحلية. أعد فتح القارئ وتحقق من آخر عملية حفظ."),
        _ => ("Saving could not be confirmed. Unsaved changes may be lost. Quit anyway?", "The local service stopped. Reopen the reader and check your last save."),
    };
    if service_lost { lost } else { save }
}

pub fn external_url(text: &str) -> Option<reqwest::Url> {
    if text.len() > 8192 || text.chars().any(char::is_control) {
        return None;
    }
    let url = reqwest::Url::parse(text).ok()?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.has_host() || !url.username().is_empty() || url.password().is_some()
        || url.origin().ascii_serialization() == super::origin().trim_end_matches('/')
    {
        return None;
    }
    Some(url)
}

#[cfg(windows)]
pub fn open_link(hwnd: HWND, text: &str) {
    if let Some(url) = external_url(text) {
        unsafe {
            ShellExecuteW(Some(hwnd), w!("open"), &HSTRING::from(url.as_str()),
                          PCWSTR::null(), PCWSTR::null(), SW_SHOWNORMAL);
        }
    }
}

#[cfg(windows)]
pub fn theme(view: &ICoreWebView2, data: &Value) {
    let Some(hex) = data["paper"].as_str().and_then(|p| p.strip_prefix('#'))
        .filter(|h| h.len() == 6 && h.bytes().all(|b| b.is_ascii_hexdigit())) else { return };
    let Ok(rgb) = u32::from_str_radix(hex, 16) else { return };
    let scheme = match data["scheme"].as_str() {
        Some("dark") => COREWEBVIEW2_PREFERRED_COLOR_SCHEME_DARK,
        Some("light") => COREWEBVIEW2_PREFERRED_COLOR_SCHEME_LIGHT,
        _ => return,
    };
    unsafe {
        if let Some(ctrl) = controller().and_then(|c| c.cast::<ICoreWebView2Controller2>().ok()) {
            let _ = ctrl.SetDefaultBackgroundColor(COREWEBVIEW2_COLOR {
                A: 255, R: (rgb >> 16) as u8, G: (rgb >> 8) as u8, B: rgb as u8,
            });
        }
        if let Ok(profile) = view.cast::<ICoreWebView2_13>().and_then(|v| v.Profile()) {
            let _ = profile.SetPreferredColorScheme(scheme);
        }
    }
}

// Accept coordinates only. Never pass a method name or an untrusted parameter map to WebView2.
pub fn clip(data: &Value) -> Option<Value> {
    let (x, y) = (data["x"].as_u64()?, data["y"].as_u64()?);
    let (w, h) = (data["width"].as_u64()?, data["height"].as_u64()?);
    let scale = data["scale"].as_f64()?;
    if w < 12 || h < 12 || x.checked_add(w)? > 32768 || y.checked_add(h)? > 32768
        || !(scale > 0.0 && scale <= 1.0)
        || w.max(h) as f64 * scale > 1800.01 || (w * h) as f64 * scale * scale > 2_000_001.0 {
        return None;
    }
    Some(json!({"x":x,"y":y,"width":w,"height":h,"scale":scale}))
}

#[cfg(windows)]
pub fn capture(view: &ICoreWebView2, data: &Value) -> windows::core::Result<()> {
    let Some(id) = data["id"].as_u64() else { return Ok(()) };
    if let Some(clip) = clip(data) {
        let params = json!({"format":"png","clip":clip,"fromSurface":true,"captureBeyondViewport":false});
        let target = view.clone();
        let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |status, result| {
            let parsed = status.ok().and_then(|_| serde_json::from_str::<Value>(&result).ok());
            let png = parsed.as_ref().and_then(|v| v["data"].as_str()).filter(|s| s.starts_with("iVBORw0KGgo"));
            let reply = json!({"id":id, "crop":png.filter(|s| s.len() <= 1_398_104),
                               "resize":png.is_some_and(|s| s.len() > 1_398_104)});
            unsafe { target.PostWebMessageAsJson(&HSTRING::from(reply.to_string())) }
        }));
        unsafe {
            if view.CallDevToolsProtocolMethod(w!("Page.captureScreenshot"),
                    &HSTRING::from(params.to_string()), &handler).is_ok() {
                return Ok(());
            }
        }
    }
    let failure = json!({"id":id,"crop":null});
    unsafe { view.PostWebMessageAsJson(&HSTRING::from(failure.to_string())) }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn links_are_web_only_and_never_expose_the_local_session() {
        for url in ["https://example.org/a.pdf#page=5", "http://example.org"] {
            assert!(external_url(url).is_some());
        }
        for bad in ["javascript:alert(1)", "file:///C:/Windows", "data:text/plain,x", "mailto:a@b",
            "https://a:b@example.org", "https://b@a", &format!("{}open#private", super::super::origin())] {
            assert!(external_url(bad).is_none());
        }
    }
    #[test]
    fn crop_bounds_and_parameters_are_checked() {
        let rect = json!({"x":10,"y":20,"width":600,"height":400,"scale":1,"extra":true});
        assert!(clip(&rect).unwrap().get("extra").is_none());
        for (key, bad) in [("x",json!(-1)),("width",json!(u64::MAX)),("height",json!(4)),
                ("height",json!(2000)),("scale",json!(0)),("scale",json!(2))] {
            let mut r = rect.clone();
            r[key] = bad;
            assert!(clip(&r).is_none());
        }
    }
}
