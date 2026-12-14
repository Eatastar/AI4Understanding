use crate::{
    profiles::*,
    service::{App, json_response, response},
    store::*,
};
use axum::response::Response;
use reqwest::{RequestBuilder, Url};
use serde_json::{Value as V, json};
use std::{collections::HashSet, net::IpAddr, time::Duration};

const WEB: &str = "Model web search";
fn public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(a) => {
            let [x, y, z, _] = a.octets();
            !(a.is_private()
                || a.is_loopback()
                || a.is_link_local()
                || a.is_documentation()
                || x == 0
                || x >= 224
                || (x == 100 && (64..=127).contains(&y))
                || (x == 198 && (y == 18 || y == 19))
                || (x == 192 && y == 0 && z == 0))
        }
        IpAddr::V6(a) => {
            let parts = a.segments();
            (0x2000..0x4000).contains(&parts[0])
                && parts[0] != 0x2002
                && !(parts[0] == 0x2001 && (parts[1] < 512 || parts[1] == 0xdb8))
                && parts[0] != 0x3fff
        }
    }
}
fn link(s: &str) -> Option<Url> {
    let url = Url::parse(s).ok()?;
    let host = url.host_str()?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
        || host == "localhost"
        || host.ends_with(".local")
        || !host.contains('.')
        || host.parse::<IpAddr>().is_ok_and(|ip| !public(ip))
    {
        return None;
    }
    Some(url)
}
async fn pdf(s: &str) -> Res<Response> {
    let err = "仅支持可访问的公开 HTTPS PDF 链接。";
    let mut url = link(s).ok_or(err)?;
    for _ in 0..=4 {
        check(url.scheme() == "https", err)?;
        let name = url.host_str().ok_or(err)?;
        let ips = tokio::net::lookup_host((name, 443))
            .await
            .map_err(|_| err)?
            .collect::<Vec<_>>();
        check(
            !ips.is_empty() && ips.iter().all(|addr| public(addr.ip())),
            err,
        )?;
        let c = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .no_proxy()
            .resolve_to_addrs(name, &ips)
            .timeout(Duration::from_secs(40))
            .build()
            .map_err(|_| err)?;
        let r = c
            .get(url.clone())
            .header("accept", "application/pdf, application/octet-stream")
            .send()
            .await
            .map_err(|_| err)?;
        if r.status().is_redirection() {
            let next = url
                .join(
                    r.headers()
                        .get("location")
                        .and_then(|s| s.to_str().ok())
                        .ok_or(err)?,
                )
                .map_err(|_| err)?;
            url = link(next.as_str()).ok_or(err)?;
            continue;
        }
        let data = payload(r, 50 * 1024 * 1024).await?;
        check(data.starts_with(b"%PDF-"), err)?;
        return Ok(response(data, "application/pdf"));
    }
    Err(err.into())
}
fn text(s: &str, max: usize) -> String {
    s.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(max)
        .collect()
}
fn record(provider: &str, title: &str, url: &str, excerpt: &str, pdf_url: &str) -> Option<V> {
    let u = link(url)?;
    let t = text(title, 420);
    if t.is_empty() {
        return None;
    }
    let mut r = json!({"id":format!("source-{}",&hash(u.as_str().as_bytes())[..24]),"provider":provider,"title":t,"webUrl":u.as_str(),"evidence":"metadata"});
    let web = provider == WEB || provider == "Tavily";
    if !excerpt.trim().is_empty() {
        r["excerpt"] = json!(text(excerpt, 1600));
        r["evidence"] = json!(if web { "snippet" } else { "abstract" })
    }
    if web {
        r["mediaType"] = json!("web")
    }
    if let Some(p) = link(pdf_url) {
        if p.scheme() == "https" {
            r["pdfUrl"] = json!(p.as_str())
        }
    }
    Some(r)
}
async fn fetch(req: RequestBuilder) -> Res<Vec<u8>> {
    let r = req
        .header("user-agent", "AI4Understanding/0.2")
        .timeout(Duration::from_secs(24))
        .send()
        .await
        .map_err(|_| "unavailable")?;
    if r.status().as_u16() == 429 {
        return Err("rate_limited".into());
    }
    payload(r, 6_000_000).await
}
fn tag<'a>(entry: &'a str, k: &str) -> &'a str {
    entry
        .split_once(&format!("<{k}>"))
        .and_then(|(_, a)| a.split_once(&format!("</{k}>")))
        .map(|x| x.0.trim())
        .unwrap_or("")
}
async fn academic(provider: &str, q: &str) -> Res<Vec<V>> {
    let c = http()?;
    if provider == "arXiv" {
        let raw = fetch(
            c.get("https://export.arxiv.org/api/query")
                .query(&[("max_results", "8"), ("search_query", &format!("all:{q}"))]),
        )
        .await?;
        let text = std::str::from_utf8(&raw).map_err(|_| "unavailable")?;
        return Ok(text
            .split("<entry>")
            .skip(1)
            .filter_map(|entry| {
                let id = tag(entry, "id").split_once("/abs/")?.1;
                let mut r = record(
                    provider,
                    tag(entry, "title"),
                    &format!("https://arxiv.org/abs/{id}"),
                    tag(entry, "summary"),
                    &format!("https://arxiv.org/pdf/{id}"),
                )?;
                let authors = entry
                    .split("<author>")
                    .skip(1)
                    .map(|a| tag(a, "name"))
                    .collect::<Vec<_>>()
                    .join(", ");
                if !authors.is_empty() {
                    r["authors"] = json!(super::search::text(&authors, 240))
                }
                if let Some(y) = tag(entry, "published")
                    .get(..4)
                    .and_then(|s| s.parse::<u32>().ok())
                {
                    r["year"] = json!(y)
                }
                Some(r)
            })
            .take(8)
            .collect());
    }
    let cross = provider == "Crossref";
    let req = if cross {
        c.get("https://api.crossref.org/v1/works")
            .query(&[("query.bibliographic", q), ("rows", "5")])
    } else {
        c.get("https://api.semanticscholar.org/graph/v1/paper/search")
            .query(&[
                ("query", q),
                ("limit", "8"),
                (
                    "fields",
                    "title,authors,year,abstract,url,openAccessPdf,externalIds,venue,citationCount",
                ),
            ])
    };
    let j = parse(&fetch(req).await?)?;
    let mut rows = vec![];
    for item in array(if cross {
        &j["message"]["items"]
    } else {
        &j["data"]
    })? {
        let (title, url, doi, year, count, authors) = if cross {
            (
                strv(&item["title"][0]),
                strv(&item["URL"]),
                strv(&item["DOI"]),
                &item["issued"]["date-parts"][0][0],
                &item["is-referenced-by-count"],
                &item["author"],
            )
        } else {
            (
                strv(&item["title"]),
                strv(&item["url"]),
                strv(&item["externalIds"]["DOI"]),
                &item["year"],
                &item["citationCount"],
                &item["authors"],
            )
        };
        if let Some(mut rec) = record(
            provider,
            title,
            url,
            strv(&item["abstract"]),
            strv(&item["openAccessPdf"]["url"]),
        ) {
            let names = authors
                .as_array()
                .into_iter()
                .flatten()
                .map(|a| {
                    if cross {
                        format!("{} {}", strv(&a["given"]), strv(&a["family"]))
                    } else {
                        strv(&a["name"]).to_string()
                    }
                })
                .collect::<Vec<_>>()
                .join(", ");
            if !names.is_empty() {
                rec["authors"] = json!(text(&names, 240))
            }
            if year.as_u64().is_some() {
                rec["year"] = year.clone()
            }
            if count.as_u64().is_some() {
                rec["citationCount"] = count.clone();
                rec["citationProvider"] = json!(provider)
            }
            if !doi.is_empty() {
                rec["doi"] = json!(text(doi, 200))
            }
            rows.push(rec)
        }
    }
    Ok(rows)
}
async fn web_model(cfg: &V, q: &str) -> Res<Vec<V>> {
    let prompt = format!(
        "Search for sources relevant to the query. Cite each source with its own link. Search query: {q}"
    );
    let (path, body) = match strv(&cfg["apiFormat"]) {
        "anthropic-messages" => (
            "messages",
            json!({"model":cfg["model"],"max_tokens":1024,"tools":[{"type":"web_search_20250305","name":"web_search","max_uses":1}],"messages":[{"role":"user","content":prompt}]}),
        ),
        "openai-responses" => (
            "responses",
            json!({"model":cfg["model"],"input":prompt,"tools":[{"type":"web_search"}],"tool_choice":"required","max_tool_calls":1,"max_output_tokens":1400,"store":false}),
        ),
        _ => (
            "chat/completions",
            json!({"model":cfg["model"],"messages":[{"role":"user","content":prompt}],"max_completion_tokens":1400,"web_search_options":{}}),
        ),
    };
    let j = parse(&fetch(request(cfg, path, false)?.json(&body)).await?)?;
    let mut rows = vec![];
    fn visit(v: &V, rows: &mut Vec<V>) {
        if let Some(arr) = v.as_array() {
            for child in arr {
                visit(child, rows)
            }
        }
        if let Some(obj) = v.as_object() {
            if let Some(r) = record(
                WEB,
                strv(&v["title"]),
                strv(&v["url"]),
                strv(&v["cited_text"]),
                "",
            ) {
                rows.push(r)
            }
            for child in obj.values() {
                visit(child, rows)
            }
        }
    }
    visit(&j, &mut rows);
    check(!rows.is_empty(), "unverified")?;
    Ok(rows)
}
async fn tavily(key: &str, q: &str) -> Res<Vec<V>> {
    let req = http()?
        .post("https://api.tavily.com/search")
        .bearer_auth(key)
        .json(&json!({"query":q,"max_results":6}));
    let d = parse(&fetch(req).await?)?;
    Ok(array(&d["results"])?
        .iter()
        .filter_map(|s| {
            record(
                "Tavily",
                strv(&s["title"]),
                strv(&s["url"]),
                strv(&s["content"]),
                "",
            )
        })
        .collect())
}
pub async fn route(app: &App, path: &str, v: V) -> Res<Response> {
    if path.ends_with("/pdf") {
        return pdf(strv(&v["url"])).await;
    }
    if path.ends_with("/web-check") {
        let p = picked(app, Some(&v["id"]))?;
        let status = if web_model(
            &p,
            "Clay Mathematics Institute official Riemann Hypothesis page",
        )
        .await
        .is_ok()
        {
            let t = mark_web(app, &p)?;
            json!({"status":"verified","verifiedAt":t})
        } else {
            json!({"status":"unverified"})
        };
        return Ok(json_response(status));
    }
    let scope = v["scope"].as_str().unwrap_or("project");
    let query = array(&v["queries"])?;
    let (max, limit) = match scope {
        "papers" => (2, 5),
        "project" => (3, 10),
        "web" => (1, 4),
        _ => return Err("无效检索范围。".into()),
    };
    check(
        !query.is_empty()
            && query.len() <= max
            && query
                .iter()
                .all(|v| !strv(v).trim().is_empty() && strv(v).chars().count() <= 240),
        "无效检索词。",
    )?;
    let web = if scope == "papers" {
        "academic"
    } else {
        v["webSource"].as_str().unwrap_or("tavily")
    };
    let model = if let Some(k) = web.strip_prefix("model:") {
        Some(picked(app, Some(&json!(k)))?)
    } else {
        None
    };
    let key = if web == "tavily" {
        webkey(app)?
    } else {
        String::new()
    };
    let web_only = scope == "web" || v["webOnly"] == true;
    let mut sources = vec![];
    let mut seen = HashSet::new();
    let mut issues = vec![];
    let mut assessments = json!({});
    let q = strv(&query[0]);
    let mut batches = vec![];
    if !web_only {
        let (a, b, c) = tokio::join!(
            academic("arXiv", q),
            academic("Semantic Scholar", q),
            academic("Crossref", q)
        );
        batches.extend([("arXiv", a), ("Semantic Scholar", b), ("Crossref", c)]);
        for more in &query[1..] {
            batches.push((
                "Semantic Scholar",
                academic("Semantic Scholar", strv(more)).await,
            ));
        }
    }
    if let Some(ref cfg) = model {
        let r = if cfg["webSearchVerifiedAt"].is_number() {
            web_model(cfg, q).await
        } else {
            Err("unverified".into())
        };
        batches.insert(0, (WEB, r));
    } else if !key.is_empty() {
        batches.insert(0, ("Tavily", tavily(&key, q).await))
    } else if web_only {
        issues.push(json!({"provider":"Tavily","issue":"unconfigured"}))
    }
    let mut groups = vec![];
    for (provider, r) in batches {
        match r{Ok(items)=>groups.push(items.into_iter()),Err(e)=>issues.push(json!({"provider":provider,"issue":match e.as_str(){"rate_limited"|"unverified"=>e.as_str(),_=>"unavailable"}}))}
    }
    for _ in 0..limit {
        for group in &mut groups {
            if sources.len() >= limit {
                break;
            }
            if let Some(row) = group.next() {
                let name = strv(&row["title"]).to_lowercase();
                let id = strv(&row["id"]);
                if seen.insert(name) && assessments.get(id).is_none() {
                    assessments[id] = json!({"track":"primary"});
                    sources.push(row);
                }
            }
        }
    }
    Ok(json_response(
        json!({"sources":sources,"assessments":assessments,"issues":issues,"academicOnly":key.is_empty()&&model.is_none()}),
    ))
}
