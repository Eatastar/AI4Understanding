pub use crate::profiles::{discover, profile};
use crate::{
    profiles, reading,
    service::{App, response},
    store::*,
};
use axum::{body::Body, response::Response};
use serde_json::{Value as V, json};
use tokio::sync::mpsc;
type Out = mpsc::Sender<V>;
const TRUNCATED: &str = "模型连接在回答完成前中断。已保留原内容，请重试。";
const LIMIT: &str = "达到输出上限，回答未完成。可调整预留输出或缩小范围后重试。";
const CHAT: &str = "openai-chat";
const RESP: &str = "openai-responses";
const ANTH: &str = "anthropic-messages";

// Extract only a documented size, never echo a provider error body (it may quote private input).
fn context_rejection(status: u16, body: &V) -> Option<String> {
    let error = body.get("error").unwrap_or(body);
    let message = error["message"].as_str().or(error.as_str()).unwrap_or("").to_ascii_lowercase();
    let code = strv(&error["code"]);
    if status != 413 && !matches!(code, "context_length_exceeded" | "context_window_exceeded")
        && !["maximum context", "context length", "context window", "too many tokens"]
            .iter().any(|part| message.contains(part)) {
        return None;
    }
    let limit = message.split_once("maximum context length").and_then(|(_, rest)| {
        let tail = rest.trim_start();
        let tail = tail.strip_prefix("is ").or_else(|| tail.strip_prefix("of ")).unwrap_or(tail);
        let raw = tail.trim_start_matches([' ', ':']).split_whitespace().next()?;
        raw.replace(',', "").parse::<u32>().ok().filter(|n| *n > 0)
    });
    let info = limit.map(|n| format!("报告的窗口为 {n} token"))
        .unwrap_or_else(|| "未报告可核实的数字上限".into());
    Some(format!("服务商拒绝了本次上下文大小，{info}。请减少资料、调整预留输出或更换模型。"))
}

async fn error_details(response: &mut reqwest::Response) -> V {
    let mut raw = Vec::new();
    while let Ok(Some(chunk)) = response.chunk().await {
        if raw.len() + chunk.len() > 32 * 1024 {
            return V::Null;
        }
        raw.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&raw).unwrap_or(V::Null)
}

fn wire(cfg: &V, path: &str, b: &V, turns: Vec<V>) -> (V, &'static str) {
    let mut data = json!({"model":cfg["model"],"stream":true});
    let exp = path == "/api/experiment/reply";
    if exp && b["connection"]["temperature"] == 0.2 {
        data["temperature"] = json!(0.2)
    }
    let output = b["reader"]["outputCap"].as_u64();
    let resource = match strv(&cfg["apiFormat"]) {
        RESP => {
            data["input"] = V::Array(turns);
            data["store"] = V::Bool(false);
            if let Some(n) = output {
                data["max_output_tokens"] = json!(n)
            }
            "responses"
        }
        ANTH => {
            let mut system = vec![];
            let mut rows = vec![];
            for row in turns {
                if row["role"] == "system" {
                    system.push(json!({"type":"text","text":row["content"]}))
                } else {
                    rows.push(row)
                }
            }
            if !system.is_empty() {
                data["system"] = V::Array(system)
            }
            if exp && !rows.is_empty() {
                rows[0]["content"] = json!([{"type":"text","text":rows[0]["content"],"cache_control":{"type":"ephemeral"}}])
            }
            data["max_tokens"] = json!(output.unwrap_or(4096));
            data["messages"] = V::Array(rows);
            "messages"
        }
        _ => {
            let u = reqwest::Url::parse(strv(&cfg["baseURL"])).ok();
            let host = u.as_ref().and_then(|u| u.host_str()).unwrap_or("");
            let known = matches!(host, "api.openai.com" | "api.deepseek.com");
            if let Some(n) = output.filter(|_| known || b["reader"]["purpose"] == "wiki") {
                let k = if host == "api.openai.com" {
                    "max_completion_tokens"
                } else {
                    "max_tokens"
                };
                data[k] = json!(n);
            }
            if exp || output.is_some() && known {
                data["stream_options"] = json!({"include_usage":true})
            }
            data["messages"] = V::Array(turns);
            "chat/completions"
        }
    };
    (data, resource)
}
fn usage(d: &V, format: &str) -> V {
    let mut total = json!({});
    let (read, write) = match format {
        CHAT => (
            d["prompt_tokens_details"]["cached_tokens"]
                .as_u64()
                .or(d["prompt_cache_hit_tokens"].as_u64()),
            d["prompt_tokens_details"]["cache_write_tokens"].as_u64(),
        ),
        ANTH => (
            d["cache_read_input_tokens"].as_u64(),
            d["cache_creation_input_tokens"].as_u64(),
        ),
        _ => (
            d["input_tokens_details"]["cached_tokens"].as_u64(),
            d["input_tokens_details"]["cache_write_tokens"].as_u64(),
        ),
    };
    let input = d["input_tokens"]
        .as_u64()
        .or(d["prompt_tokens"].as_u64())
        .map(|i| {
            if format == ANTH {
                i.saturating_add(read.unwrap_or(0))
                    .saturating_add(write.unwrap_or(0))
            } else {
                i
            }
        });
    let output = d["output_tokens"]
        .as_u64()
        .or(d["completion_tokens"].as_u64());
    for (k, n) in [
        ("inputTokens", input),
        ("outputTokens", output),
        (
            "totalTokens",
            d["total_tokens"]
                .as_u64()
                .or(input.zip(output).map(|(i, o)| i.saturating_add(o))),
        ),
        ("cacheReadTokens", read),
        ("cacheWriteTokens", write),
    ] {
        if let Some(n) = n {
            total[k] = json!(n)
        }
    }
    total
}
#[derive(Default)]
struct Reply {
    stopped: bool,
    terminal: bool,
    has_text: bool,
    usage: V,
}
impl Reply {
    fn event(&mut self, fmt: &str, raw: &str, event: &str) -> Res<String> {
        if raw.trim() == "[DONE]" {
            if fmt == CHAT {
                self.terminal = true
            }
            return Ok(String::new());
        }
        let d = parse(raw.as_bytes()).map_err(|_| TRUNCATED)?;
        let t = d["type"].as_str().unwrap_or(event);
        if d.get("error").is_some_and(|e| !e.is_null()) || t == "error" {
            return Err(context_rejection(200, &d)
                .unwrap_or_else(|| "模型服务返回错误，请检查连接。".into()));
        }
        let mut text = String::new();
        match fmt {
            CHAT => {
                if !d["usage"].is_null() {
                    self.usage = d["usage"].clone()
                }
                let choice = &d["choices"][0];
                text = strv(&choice["delta"]["content"]).to_string();
                if text.is_empty() {
                    text = strv(&choice["message"]["content"]).to_string()
                }
                match strv(&choice["finish_reason"]) {
                    "stop" => self.stopped = true,
                    "length" => return Err(LIMIT.into()),
                    "" => {}
                    _ => return Err(TRUNCATED.into()),
                }
            }
            RESP => match t {
                "response.output_text.delta" | "response.refusal.delta" => {
                    text = d["delta"].as_str().ok_or(TRUNCATED)?.to_owned();
                }
                "response.output_text.done" if !self.has_text => text = strv(&d["text"]).into(),
                "response.completed" => {
                    let result = &d["response"];
                    check(
                        result.is_object()
                            && (result["status"].is_null() || result["status"] == "completed"),
                        TRUNCATED,
                    )?;
                    self.usage = result["usage"].clone();
                    self.stopped = true;
                    self.terminal = true;
                    if !self.has_text {
                        for row in result["output"].as_array().into_iter().flatten() {
                            if row["type"] != "message" || (!row["role"].is_null() && row["role"] != "assistant") {
                                continue;
                            }
                            for item in row["content"].as_array().into_iter().flatten() {
                                match strv(&item["type"]) {
                                    "output_text" => text.push_str(strv(&item["text"])),
                                    "refusal" => text.push_str(strv(&item["refusal"])),
                                    _ => {}
                                }
                            }
                        }
                    }
                }
                "response.incomplete" | "response.failed" => {
                    if let Some(reason) = context_rejection(200, &d["response"]) {
                        return Err(reason);
                    }
                    return Err(if d["response"]["incomplete_details"]["reason"]
                        == "max_output_tokens"
                    {
                        LIMIT
                    } else {
                        TRUNCATED
                    }
                    .into());
                }
                _ => {}
            },
            ANTH => match t {
                "message_start" => self.usage = d["message"]["usage"].clone(),
                "content_block_start" if d["content_block"]["type"] == "text" => {
                    text = strv(&d["content_block"]["text"]).into()
                }
                "content_block_delta" if d["delta"]["type"] == "text_delta" => {
                    text = strv(&d["delta"]["text"]).into()
                }
                "message_delta" => {
                    if let Some(map) = d["usage"].as_object() {
                        if !self.usage.is_object() {
                            self.usage = json!({})
                        }
                        self.usage.as_object_mut().unwrap().extend(map.clone())
                    }
                    match strv(&d["delta"]["stop_reason"]) {
                        "end_turn" | "stop_sequence" => self.stopped = true,
                        "max_tokens" => return Err(LIMIT.into()),
                        _ => {}
                    }
                }
                "message_stop" => self.terminal = true,
                _ => {}
            },
            _ => return Err(TRUNCATED.into()),
        }
        if !text.trim().is_empty() {
            self.has_text = true
        }
        Ok(text)
    }
    fn complete(&self, fmt: &str) -> Res<()> {
        check(
            self.stopped && self.has_text && (fmt == CHAT || self.terminal),
            TRUNCATED,
        )
    }
}
// Decode lines incrementally. Some providers end a complete final event at EOF.
// Only a successful HTTP end can flush it. Reply::complete still checks protocol completion.
#[derive(Default)]
struct Events {
    line: Vec<u8>,
    event: String,
    data: String,
    started: bool,
    after_cr: bool,
}
impl Events {
    fn byte(&mut self, b: u8, fmt: &str, reply: &mut Reply) -> Res<Option<String>> {
        if std::mem::take(&mut self.after_cr) && b == b'\n' {
            return Ok(None);
        }
        if b != b'\r' && b != b'\n' {
            if self.line.len() + self.data.len() >= 16_000_000 {
                return Err("回复数据异常。".into());
            }
            self.line.push(b);
            return Ok(None);
        }
        self.after_cr = b == b'\r';
        let raw = std::str::from_utf8(&self.line).map_err(|_| TRUNCATED)?;
        let line = if std::mem::replace(&mut self.started, true) {
            raw
        } else {
            raw.strip_prefix('\u{feff}').unwrap_or(raw)
        };
        let mut text = None;
        if line.is_empty() {
            if !self.data.is_empty() {
                text = Some(reply.event(fmt, &self.data, &self.event)?);
                self.data.clear();
            }
            self.event.clear();
        } else if let Some(s) = line.strip_prefix("event:") {
            self.event = s.trim().to_owned();
        } else if let Some(s) = line.strip_prefix("data:") {
            if !self.data.is_empty() {
                self.data.push('\n');
            }
            self.data.push_str(s.strip_prefix(' ').unwrap_or(s));
        }
        self.line.clear();
        Ok(text)
    }
}
async fn stream(mut res: reqwest::Response, fmt: &str, out: &Out) -> Res<V> {
    let mut state = Reply::default();
    let mut events = Events::default();
    loop {
        let chunk = res.chunk().await.map_err(|_| TRUNCATED)?;
        for &byte in chunk.as_deref().unwrap_or(b"\n\n") {
            if let Some(text) = events.byte(byte, fmt, &mut state)? {
                if !text.is_empty() {
                    out.send(json!({"type":"delta","text":text}))
                        .await
                        .map_err(|_| TRUNCATED)?;
                }
                if state.terminal {
                    break;
                }
            }
        }
        if chunk.is_none() || state.terminal {
            break;
        }
    }
    state.complete(fmt)?;
    Ok(usage(&state.usage, fmt))
}
async fn generate(cfg: V, path: String, b: V, out: &Out) -> Res<V> {
    let turns = reading::messages(&path, &b, &cfg)?;
    if cfg["mode"] == "demo" {
        check(
            b.get("image").is_none(),
            "图片问答需要连接支持图片理解的模型。",
        )?;
        let demo = "**本地演示**\n\n本次没有调用模型。连接模型后，可针对选中的文字提问，再把问答整理到 Wiki。";
        out.send(json!({"type":"delta","text":demo}))
            .await
            .map_err(|_| TRUNCATED)?;
        return Ok(json!({"type":"done","modelLabel":"本地演示 · 未调用 AI"}));
    }
    let (mut data, resource) = wire(&cfg, &path, &b, turns);
    let estimate = reading::budget(&b, &data, &cfg)?;
    let wiki_output = b["reader"]["outputCap"].as_u64().filter(|_| b["reader"]["purpose"] == "wiki");
    let mut done = json!({"type":"done","modelLabel":cfg["model"]});
    let reader = b.get("reader").is_some();
    if reader {
        done["readerEstimate"] = json!(estimate)
    }
    let fallback = if !b["image"].is_null() {
        let original = if reader { Some(data.clone()) } else { None };
        let (state, n) = reading::attach(&mut data, &b, &cfg, estimate)?;
        if reader {
            done["readerEstimate"] = json!(n);
            done["readerImage"] = json!(state)
        }
        original.filter(|_| state == "sent")
    } else {
        None
    };
    drop(b);
    let send = |wire: &V| profiles::request(&cfg, resource, false).map(|r| r.json(wire));
    let connect = "模型服务连接失败或超时，请检查地址和网络。";
    let mut res = send(&data)?.send().await.map_err(|_| connect)?;
    if let Some(text_only) = fallback {
        if matches!(res.status().as_u16(), 400 | 415 | 422) {
            let status = res.status();
            let msg = res.text().await.unwrap_or_default().to_ascii_lowercase();
            if msg.contains("image")
                && [
                    "unsupported",
                    "not support",
                    "not supported",
                    "does not accept",
                ]
                .iter()
                .any(|s| msg.contains(s))
            {
                done["readerEstimate"] = json!(estimate);
                done["readerImage"] = json!("unsupported");
                res = send(&text_only)?.send().await.map_err(|_| connect)?;
            } else {
                return Err(format!("模型服务拒绝请求（HTTP {}）。", status.as_u16()));
            }
        }
    }
    drop(data);
    if !res.status().is_success() {
        let status = res.status().as_u16();
        if wiki_output.is_some() && matches!(status, 400 | 413 | 422) {
            if let Some(reason) = context_rejection(status, &error_details(&mut res).await) {
                return Err(reason);
            }
        }
        return Err(match status {
            401 | 403 => "模型服务未授权，请检查 API Key 和模型权限。".into(),
            413 => "资料超出模型服务的输入上限，请减少参考资料。".into(),
            429 => "模型服务请求过于频繁或额度不足。".into(),
            n => format!("模型服务请求失败（HTTP {n}）。"),
        });
    }
    let u = stream(res, strv(&cfg["apiFormat"]), out).await.map_err(|e| {
        match wiki_output {
            Some(n) if e == LIMIT => format!("草稿未完成。服务商报告达到输出上限，本次预留 {n} token。请调整 Wiki 输出预算后重试。"),
            _ => e,
        }
    })?;
    if u.as_object().is_some_and(|o| !o.is_empty()) {
        done["usage"] = u
    }
    Ok(done)
}
pub fn chat(app: &App, path: &str, input: V) -> Res<Response> {
    let cfg = profiles::picked(app, input.get("profileId"))?;
    let path = path.to_string();
    let (tx, mut rx) = mpsc::channel::<V>(16);
    tokio::spawn(async move {
        let reply = tokio::select! {
        _=tx.closed()=>return,
        result=generate(cfg,path,input,&tx)=>result
        };
        let done = reply.unwrap_or_else(|e| {
            let id = id();
            json!({"type":"error","message":format!("{e}\n诊断编号：{id}"),"requestId":id})
        });
        let _ = tx.send(done).await;
    });
    let chunks = async_stream::stream! {while let Some(v)=rx.recv().await{yield Ok::<_,std::io::Error>(format!("data: {v}\n\n"));}};
    Ok(response(
        Body::from_stream(chunks),
        "text/event-stream; charset=utf-8",
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn decode_response(raw: &str) -> Res<String> {
        let mut events = Events::default();
        let mut reply = Reply::default();
        let mut output = String::new();
        for byte in raw.bytes().chain([b'\n', b'\n']) {
            if let Some(text) = events.byte(byte, RESP, &mut reply)? {
                output.push_str(&text);
            }
        }
        reply.complete(RESP)?;
        Ok(output)
    }
    #[test]
    fn provider_limits_do_not_echo_request_or_guess_numbers() {
        let input = json!({"error":{"message":"maximum context length is 8,192 tokens. private prompt"}});
        let result = context_rejection(400, &input).unwrap();
        assert!(result.contains("8192") && !result.contains("private"));
        assert!(context_rejection(400, &json!({"error":{"message":"bad temperature 14000"}})).is_none());
        let result = context_rejection(413, &json!({})).unwrap();
        assert!(result.contains("未报告"));
    }
    #[test]
    fn split_utf8_line_endings_and_clean_eof_keep_terminal_events() {
        let delta = "data: {\"type\":\"response.output_text.delta\",\"delta\":\"原文🧪\"}";
        let done = "data: {\"type\":\"response.completed\",\"response\":{\"status\":\"completed\"}}";
        for newline in ["\r", "\n", "\r\n"] {
            let s = format!("\u{feff}{delta}{newline}{newline}{done}");
            for tail in ["", "\r", "\n", "\r\n\r\n"] {
                assert_eq!(decode_response(&format!("{s}{tail}")).unwrap(), "原文🧪");
            }
            assert!(decode_response(&s[..s.len()-1]).is_err());
        }
        assert!(decode_response(delta).is_err());
        assert!(decode_response(&format!("{delta}\n\ndata: [DONE]")).is_err());
    }
    #[test]
    fn explicit_provider_refusal_is_a_visible_answer() {
        let completed = r#"data: {"type":"response.completed","response":{"output":[{"type":"message","role":"assistant","content":[{"type":"refusal","refusal":"说明"}]}]}}"#;
        assert_eq!(decode_response(completed).unwrap(), "说明");
        let delta = r#"data: {"type":"response.refusal.delta","delta":"说明"}"#;
        assert_eq!(decode_response(&format!("{delta}\n\n{completed}")).unwrap(), "说明");
    }
    #[test]
    fn interruption_is_not_a_completed_answer() {
        let mut reply = Reply::default();
        reply
            .event(
                CHAT,
                r#"{"choices":[{"delta":{"content":"fragment"}}]}"#,
                "",
            )
            .unwrap();
        reply.event(CHAT, "[DONE]", "").unwrap();
        assert!(reply.complete(CHAT).is_err());
        assert!(
            reply
                .event(CHAT, r#"{"choices":[{"finish_reason":"length"}]}"#, "")
                .is_err()
        );
    }
    #[test]
    fn responses_and_anthropic_are_explicit() {
        let mut r = Reply::default();
        assert_eq!(
            r.event(
                RESP,
                r#"{"type":"response.output_text.delta","delta":"a"}"#,
                ""
            )
            .unwrap(),
            "a"
        );
        assert!(r.complete(RESP).is_err());
        r.event(
            RESP,
            r#"{"type":"response.completed","response":{"status":"completed"}}"#,
            "",
        )
        .unwrap();
        assert!(r.complete(RESP).is_ok());
        let mut a = Reply::default();
        a.event(
            ANTH,
            r#"{"delta":{"type":"text_delta","text":"b"}}"#,
            "content_block_delta",
        )
        .unwrap();
        a.event(
            ANTH,
            r#"{"delta":{"stop_reason":"end_turn"}}"#,
            "message_delta",
        )
        .unwrap();
        assert!(a.complete(ANTH).is_err());
        a.event(ANTH, "{}", "message_stop").unwrap();
        assert!(a.complete(ANTH).is_ok());
        assert_eq!(
            usage(
                &json!({"input_tokens":5,"output_tokens":1,"cache_read_input_tokens":9}),
                ANTH
            )["inputTokens"],
            14
        );
    }
}
