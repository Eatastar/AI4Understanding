use crate::{service::App, store::*};
use reqwest::{Client, RequestBuilder, Url, redirect::Policy};
use serde_json::{Value as V, json};
use std::{sync::OnceLock, time::Duration};

const MISSING: &str = "找不到模型连接，请重新选择。";
const BAD: &str = "请检查模型连接格式和地址。";
pub fn http() -> Res<&'static Client> {
    static CLIENT: OnceLock<Result<Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            Client::builder()
                .redirect(Policy::none())
                .connect_timeout(Duration::from_secs(22))
                .timeout(Duration::from_secs(300))
                .build()
                .map_err(|_| "无法初始化网络服务。".into())
        })
        .as_ref()
        .map_err(Clone::clone)
}
fn base() -> V {
    json!({"apiFormat":"openai-chat","baseURL":"https://api.deepseek.com","model":"deepseek-flash","systemPrompt":"请清楚、准确地回答，支持使用 Markdown，解释概念时适当举例。","imageInput":"auto"})
}
fn local(url: &Url) -> bool {
    matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"))
}
fn endpoint(v: &V) -> Res<Url> {
    let raw = strv(&v["baseURL"]);
    check(raw.len() <= 2048, BAD)?;
    let url = Url::parse(raw).map_err(|_| BAD)?;
    check(
        url.username().is_empty()
            && url.password().is_none()
            && url.query().is_none()
            && url.fragment().is_none()
            && url.host().is_some()
            && (url.scheme() == "https" || url.scheme() == "http" && local(&url)),
        BAD,
    )?;
    Ok(url)
}
pub fn url(cfg: &V, resource: &str) -> Res<String> {
    let u = endpoint(cfg)?;
    let mut base = u.as_str().trim_end_matches('/').to_owned();
    let mut changed = false;
    for tail in ["/chat/completions", "/responses", "/messages", "/models"] {
        if base.ends_with(tail) {
            base.truncate(base.len() - tail.len());
            changed = true;
            break;
        }
    }
    if !changed
        && u.path().trim_end_matches('/').is_empty()
        && !(u.host_str() == Some("api.deepseek.com") && resource == "models")
    {
        base.push_str("/v1");
    }
    Ok(format!("{base}/{resource}"))
}
pub fn request(p: &V, resource: &str, get: bool) -> Res<RequestBuilder> {
    let target = url(p, resource)?;
    let c = http()?;
    let mut req = if get { c.get(target) } else { c.post(target) };
    let key = key(p)?;
    if p["apiFormat"] == "anthropic-messages" {
        req = req.header("anthropic-version", "2023-06-01");
        if !key.is_empty() {
            req = req.header("x-api-key", key);
        }
    } else if !key.is_empty() {
        req = req.bearer_auth(key);
    }
    Ok(req)
}
fn key(p: &V) -> Res<String> {
    let s = strv(&p["encryptedApiKey"]);
    if s.is_empty() {
        return Ok(String::new());
    }
    open(
        &format!("model|{}|{}", strv(&p["apiFormat"]), strv(&p["baseURL"])),
        s,
    )
}
fn read(app: &App) -> Res<V> {
    read_at(&app.root)
}
fn read_at(root: &std::path::Path) -> Res<V> {
    let file = root.join("models.json");
    if !file.try_exists().map_err(io_err)? {
        return Ok(json!({"mode":"demo","profiles":[],"activeProfileId":null,"default":base()}));
    }
    let v = parse(&load(&file, 8_000_000)?)?;
    check(
        v["profiles"].is_array()
            && v["default"].is_object()
            && matches!(strv(&v["mode"]), "api" | "demo"),
        "无法读取模型设置，原文件未覆盖。",
    )?;
    Ok(v)
}
fn commit(app: &App, v: &V) -> Res<()> {
    atomic(&app.root.join("models.json"), v.to_string().as_bytes())
}
fn find<'a>(v: &'a V, k: &V) -> Res<&'a V> {
    check(k.is_string(), MISSING)?;
    array(&v["profiles"])?
        .iter()
        .find(|p| p["id"] == *k)
        .ok_or(MISSING.into())
}
fn active(v: &V) -> Res<&V> {
    if v["activeProfileId"].is_null() {
        Ok(&v["default"])
    } else {
        find(v, &v["activeProfileId"])
    }
}

// Existing opt-ins without a pinned profile stay restricted to DeepSeek.
#[cfg(windows)]
fn official_speech(url: &Url) -> bool {
    url.scheme() == "https" && url.host_str() == Some("api.deepseek.com")
        && url.port().is_none()
        && matches!(url.path().trim_end_matches('/'),
            "" | "/v1" | "/chat/completions" | "/v1/chat/completions" | "/responses" | "/v1/responses")
}

#[cfg(windows)]
fn speech_connection(v: &V) -> Res<&V> {
    check(v["mode"] == "api", MISSING)?;
    let eligible = |p: &V| !strv(&p["encryptedApiKey"]).is_empty()
        && endpoint(p).is_ok_and(|url| official_speech(&url));
    let current = active(v)?;
    if eligible(current) { return Ok(current); }
    let mut options = array(&v["profiles"])?.iter().chain([&v["default"]]).filter(|p| eligible(p));
    let one = options.next().ok_or(MISSING)?;
    check(options.next().is_none(), MISSING)?;
    Ok(one)
}

#[cfg(windows)]
const DEEPSEEK_ASR: &str = "https://api.deepseek.com/v1/tools/asr";

// The renderer can select an existing connection. It cannot supply a
// destination or key. Require re-selection after the address changes.
#[cfg(windows)]
fn speech_target(p: &V) -> Res<V> {
    let u = endpoint(p)?;
    check(!strv(&p["encryptedApiKey"]).is_empty() || local(&u), MISSING)?;
    let target = if official_speech(&u) {
        DEEPSEEK_ASR.to_owned()
    } else {
        check(u.host_str() != Some("api.deepseek.com") &&
            matches!(strv(&p["apiFormat"]), "openai-chat" | "openai-responses"), BAD)?;
        if u.path().trim_end_matches('/').ends_with("/audio/transcriptions") {
            u.as_str().trim_end_matches('/').to_owned()
        } else { url(p, "audio/transcriptions")? }
    };
    Ok(json!({"address":target, "fingerprint":hash(target.as_bytes()), "deepseek":target==DEEPSEEK_ASR}))
}

#[cfg(windows)]
pub type SpeechRequest = (RequestBuilder, Option<String>);

#[cfg(windows)]
fn build_speech_request(settings: &V, choice: &V) -> Res<SpeechRequest> {
    if choice.is_null() {
        let token = key(speech_connection(settings)?)?;
        check(!token.is_empty(), MISSING)?;
        return Ok((http()?.post(DEEPSEEK_ASR).bearer_auth(token), None));
    }
    let p = find(settings, &choice["profileId"])?;
    let target = speech_target(p)?;
    check(choice["fingerprint"] == target["fingerprint"], MISSING)?;
    let model = if target["deepseek"] == true { None } else {
        let value = strv(&choice["model"]).trim();
        check(!value.is_empty() && value.len() <= 200 && !value.chars().any(char::is_control), BAD)?;
        Some(value.to_owned())
    };
    let token = key(p)?;
    let mut req = http()?.post(strv(&target["address"]));
    if !token.is_empty() { req = req.bearer_auth(token); }
    Ok((req, model))
}

#[cfg(windows)]
pub fn speech_request(root: &std::path::Path, choice: &V) -> Res<SpeechRequest> {
    build_speech_request(&read_at(root)?, choice)
}

#[cfg(all(windows, test))]
#[test]
fn speech_uses_only_an_unambiguous_official_connection() {
    let mut v = json!({"mode":"api", "activeProfileId":null,
        "default":{"baseURL":"https://example.org","encryptedApiKey":"stub"},
        "profiles":[{"id":"a","encryptedApiKey":"stub"}]});
    for url in ["https://api.deepseek.com.example.org", "http://api.deepseek.com",
        "https://api.deepseek.com:8080", "https://api.deepseek.com/?q=bad", "https://api.deepseek.com/other"] {
        v["profiles"][0]["baseURL"] = json!(url);
        assert!(speech_connection(&v).is_err());
    }
    v["profiles"][0]["baseURL"] = json!("https://api.deepseek.com/v1/");
    assert_eq!(speech_connection(&v).unwrap()["id"], "a");
    v["default"]["baseURL"] = json!("https://api.deepseek.com");
    v["activeProfileId"] = json!("a");
    assert_eq!(speech_connection(&v).unwrap()["id"], "a");
    v["default"]["baseURL"] = json!("https://example.org");
    v["activeProfileId"] = V::Null;
    v["profiles"].as_array_mut().unwrap().push(json!({"id":"b","baseURL":"https://api.deepseek.com","encryptedApiKey":"stub"}));
    assert!(speech_connection(&v).is_err());
    v["activeProfileId"] = json!("a");
    v["mode"] = json!("demo");
    assert!(speech_connection(&v).is_err());
}

#[cfg(all(windows, test))]
#[test]
fn dictation_pins_destination_independently_and_rejects_stale_profiles() {
    let mut settings = json!({"mode":"api","activeProfileId":"chat","profiles":[
        {"id":"chat","baseURL":"https://api.deepseek.com","encryptedApiKey":"unused"},
        {"id":"speech","apiFormat":"openai-chat","baseURL":"http://127.0.0.1:9001/v1/chat/completions"}
    ]});
    let public_profile = public(&settings["profiles"][1], true);
    let mut choice = json!({"profileId":"speech","fingerprint":public_profile["speech"]["fingerprint"],"model":"voice-v1"});
    let (request,model) = build_speech_request(&settings,&choice).unwrap();
    assert_eq!(model.as_deref(),Some("voice-v1"));
    assert_eq!(request.build().unwrap().url().as_str(),"http://127.0.0.1:9001/v1/audio/transcriptions");
    assert_eq!(settings["activeProfileId"],"chat");
    for id in ["deleted","chat"] {
        choice["profileId"]=json!(id);
        assert!(build_speech_request(&settings,&choice).is_err());
    }
    choice["profileId"]=json!("speech");
    for bad in ["","a\r\nb"] {
        choice["model"]=json!(bad);
        assert!(build_speech_request(&settings,&choice).is_err());
    }
    choice["model"]=json!("voice-v1");
    settings["profiles"][1]["baseURL"]=json!("http://127.0.0.1:9002");
    assert!(build_speech_request(&settings,&choice).is_err());
    assert!(speech_target(&json!({"baseURL":"http://example.org","apiFormat":"openai-chat"})).is_err());
    assert_eq!(speech_target(&settings["profiles"][0]).unwrap()["address"],DEEPSEEK_ASR);
}

fn checked(v: &V, old: &V, required: bool, model: bool) -> Res<V> {
    check(v.is_object(), BAD)?;
    let mut p = old.clone();
    for (k, max) in [
        ("baseURL", 2048),
        ("apiFormat", 40),
        ("model", 200),
        ("systemPrompt", 16000),
        ("imageInput", 20),
    ] {
        if let Some(x) = v.get(k) {
            let s = x.as_str().ok_or(BAD)?;
            check(s.encode_utf16().count() <= max, BAD)?;
            p[k] = json!(if k == "systemPrompt" { s } else { s.trim() });
        }
    }
    check(
        matches!(
            strv(&p["apiFormat"]),
            "openai-chat" | "openai-responses" | "anthropic-messages"
        ) && matches!(strv(&p["imageInput"]), "auto" | "supported" | "unsupported"),
        BAD,
    )?;
    let u = endpoint(&p)?;
    p["baseURL"] = json!(u.as_str().trim_end_matches('/'));
    if p["baseURL"] != old["baseURL"]
        || p["apiFormat"] != old["apiFormat"]
        || v["clearApiKey"] == true
    {
        p.as_object_mut().unwrap().remove("encryptedApiKey");
    }
    let secret = strv(&v["apiKey"]).trim();
    check(secret.len() <= 8192 && !secret.contains(['\n', '\r']), BAD)?;
    if !secret.is_empty() && v["clearApiKey"] != true {
        p["encryptedApiKey"] = json!(seal(
            &format!("model|{}|{}", strv(&p["apiFormat"]), strv(&p["baseURL"])),
            secret
        )?);
    }
    if ["model", "apiFormat", "baseURL", "encryptedApiKey"]
        .iter()
        .any(|k| p[*k] != old[*k])
    {
        p.as_object_mut().unwrap().remove("webSearchVerifiedAt");
    }
    if model {
        check(!strv(&p["model"]).is_empty(), "请填写模型名称。")?
    }
    if required && !local(&u) {
        check(!key(&p)?.is_empty(), "请在实验版里配置自己的模型连接。")?
    }
    Ok(p)
}
fn public(p: &V, details: bool) -> V {
    let has = !strv(&p["encryptedApiKey"]).is_empty();
    let mut out = json!({"hasApiKey":has});
    for field in [
        "model",
        "apiFormat",
        "baseURL",
        "systemPrompt",
        "imageInput",
    ] {
        out[field] = p[field].clone()
    }
    if details {
        out["name"] = p["name"].clone();
        out["id"] = p["id"].clone();
        out["keySaved"] = json!(has);
        #[cfg(windows)]
        if let Ok(target) = speech_target(p) { out["speech"] = target; }
    }
    out
}
pub fn picked(app: &App, which: Option<&V>) -> Res<V> {
    let _lock = app.profiles.lock().unwrap();
    let v = read(app)?;
    let (p, real) = match which {
        Some(V::Null) => (&v["default"], false),
        Some(k) => (find(&v, k)?, true),
        None => (active(&v)?, v["mode"] == "api"),
    };
    let mut c = checked(&json!({}), p, real, real)?;
    c["mode"] = json!(if real { "api" } else { "demo" });
    Ok(c)
}
pub fn webkey(app: &App) -> Res<String> {
    let f = app.root.join("search.dpapi");
    if !f.try_exists().map_err(io_err)? {
        return Ok(String::new());
    }
    open(
        "search",
        std::str::from_utf8(&load(&f, 4096)?).map_err(|_| BAD)?,
    )
}
pub fn mark_web(app: &App, cfg: &V) -> Res<u64> {
    let _lock = app.profiles.lock().unwrap();
    let mut v = read(app)?;
    let p = v["profiles"]
        .as_array_mut()
        .ok_or(BAD)?
        .iter_mut()
        .find(|p| p["id"] == cfg["id"])
        .ok_or(MISSING)?;
    check(
        ["model", "apiFormat", "baseURL", "encryptedApiKey"]
            .iter()
            .all(|k| p[*k] == cfg[*k]),
        "连接已改变。",
    )?;
    let time = now();
    p["webSearchVerifiedAt"] = json!(time);
    commit(app, &v)?;
    Ok(time)
}
pub fn profile(app: &App, path: &str, input: V) -> Res<V> {
    let _lock = app.profiles.lock().unwrap();
    let mut v = read(app)?;
    if path == "/api/inquiry/web-settings" {
        if !input.is_null() {
            let key = input["key"].as_str().ok_or(BAD)?;
            check(
                key.len() <= 400
                    && key
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b)),
                BAD,
            )?;
            atomic(
                &app.root.join("search.dpapi"),
                seal("search", key)?.as_bytes(),
            )?;
        }
        let connections = array(&v["profiles"])?
            .iter()
            .map(|p| {
                let mut item = json!({"id":p["id"],"name":p["name"],"model":p["model"]});
                if let Some(t) = p.get("webSearchVerifiedAt") {
                    item["webSearchVerifiedAt"] = t.clone()
                }
                item
            })
            .collect::<Vec<_>>();
        return Ok(
            json!({"configured":!webkey(app)?.is_empty(),"persistent":true,"connections":connections}),
        );
    }
    if !input.is_null() {
        match path {
            "/api/settings" => {
                let mode = input.get("mode").unwrap_or(&v["mode"]).clone();
                check(matches!(strv(&mode), "api" | "demo"), BAD)?;
                let p = checked(&input, active(&v)?, mode == "api", mode == "api")?;
                if v["activeProfileId"].is_null() {
                    v["default"] = p
                } else {
                    let pos = array(&v["profiles"])?
                        .iter()
                        .position(|q| q["id"] == v["activeProfileId"])
                        .ok_or(MISSING)?;
                    v["profiles"][pos] = p
                }
                v["mode"] = mode;
            }
            "/api/profiles" => {
                let new = input.get("id").is_none();
                let old = if new {
                    check(
                        array(&v["profiles"])?.len() < 50,
                        "最多保存 50 份模型配置。",
                    )?;
                    base()
                } else {
                    find(&v, &input["id"])?.clone()
                };
                let mut p = checked(&input, &old, false, true)?;
                let name = strv(&input["name"]).trim();
                check(
                    !name.is_empty() && name.encode_utf16().count() <= 80,
                    "请填写配置名称。",
                )?;
                p["name"] = json!(name);
                if new {
                    p["id"] = json!(id())
                }
                if input["activate"] != false {
                    v["activeProfileId"] = p["id"].clone();
                    v["mode"] = json!("api")
                }
                let profiles = v["profiles"].as_array_mut().ok_or(BAD)?;
                if new {
                    profiles.push(p)
                } else {
                    *profiles
                        .iter_mut()
                        .find(|q| q["id"] == input["id"])
                        .ok_or(MISSING)? = p
                }
            }
            "/api/profiles/select" | "/api/profiles/delete" => {
                let k = input.get("profileId").ok_or(MISSING)?;
                if !k.is_null() {
                    find(&v, k)?;
                }
                if path.ends_with("delete") {
                    check(k.is_string(), MISSING)?;
                    v["profiles"]
                        .as_array_mut()
                        .unwrap()
                        .retain(|p| p["id"] != *k);
                    if v["activeProfileId"] == *k {
                        v["activeProfileId"] = V::Null;
                        v["mode"] = json!("demo")
                    }
                } else {
                    v["activeProfileId"] = k.clone();
                    v["mode"] = json!(if k.is_null() { "demo" } else { "api" })
                }
            }
            _ => return Err(BAD.into()),
        }
        commit(app, &v)?;
    }
    let mut out = public(active(&v)?, false);
    out["profiles"] = V::Array(
        array(&v["profiles"])?
            .iter()
            .map(|p| public(p, true))
            .collect(),
    );
    out["mode"] = v["mode"].clone();
    out["activeProfileId"] = v["activeProfileId"].clone();
    out["persistence"] = json!("encrypted");
    Ok(out)
}
pub async fn payload(mut r: reqwest::Response, limit: usize) -> Res<Vec<u8>> {
    check(
        r.status().is_success(),
        &format!("上游请求失败（HTTP {}）。", r.status().as_u16()),
    )?;
    let mut bytes = vec![];
    while let Some(chunk) = r.chunk().await.map_err(|_| "响应中断。")? {
        check(bytes.len() + chunk.len() <= limit, "返回数据过大。")?;
        bytes.extend_from_slice(&chunk)
    }
    Ok(bytes)
}
pub async fn discover(app: &App, input: V) -> Res<V> {
    let v = read(app)?;
    let old = match input.get("id") {
        Some(k) => find(&v, k)?.clone(),
        _ => base(),
    };
    let cfg = checked(&input, &old, true, false)?;
    let r = request(&cfg, "models", true)?
        .send()
        .await
        .map_err(|_| "无法连接模型服务。")?;
    let raw = parse(&payload(r, 5_000_000).await?)?;
    let mut result = vec![];
    for a in array(&raw["data"])? {
        let k = strv(&a["id"]);
        if k.is_empty() || k.len() > 512 {
            continue;
        }
        let mut item = json!({"id":k});
        for (field, keys) in [
            (
                "contextWindow",
                ["context_length", "context_window", "contextWindow"],
            ),
            (
                "maxInput",
                ["max_input_tokens", "maxInput", "input_token_limit"],
            ),
            (
                "maxOutput",
                ["max_output_tokens", "maxOutput", "output_token_limit"],
            ),
        ] {
            if let Some(n) = keys.iter().find_map(|s| a[*s].as_u64()) {
                item[field] = json!(n)
            }
        }
        if a["display_name"].is_string() {
            item["label"] = a["display_name"].clone()
        }
        result.push(item)
    }
    check(
        !result.is_empty() && result.len() <= 10000,
        "未返回可用的模型列表。",
    )?;
    Ok(json!({"models":result}))
}
