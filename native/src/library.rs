use crate::store::*;
use flate2::{Compression, read::GzDecoder, write::GzEncoder};
use serde_json::{Value as V, json};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs,
    io::{Read, Write},
    path::Path,
};

const BAD: &str = "Wiki 条目或暂存资料格式无效。";
const STALE: &str = "条目已经更新，请重新打开再编辑。";
const PAGE: u64 = 8_000_000;
fn text(v: &V, n: usize) -> Res<&str> {
    let s = strv(v);
    check(!s.trim().is_empty() && s.encode_utf16().count() <= n, BAD)?;
    Ok(s)
}
fn key(v: &V) -> Res<&str> {
    let s = strv(v);
    check(
        s.len() == 41
            && s.starts_with("wiki_")
            && s[5..].bytes().all(|b| b.is_ascii_hexdigit() || b == b'-'),
        BAD,
    )?;
    Ok(s)
}
fn children(v: &V) -> impl Iterator<Item = &V> {
    v["content"].as_array().into_iter().flatten()
}
fn validate_node(n: &mut V, create: bool, seen: &mut HashSet<String>, depth: usize) -> Res<()> {
    check(depth <= 48 && n.is_object(), BAD)?;
    let ty = strv(&n["type"]).to_owned();
    check(
        matches!(
            ty.as_str(),
            "doc"
                | "paragraph"
                | "heading"
                | "inlineMath"
                | "blockMath"
                | "wikiLink"
                | "sourceCite"
                | "text"
                | "hardBreak"
                | "horizontalRule"
                | "bulletList"
                | "orderedList"
                | "listItem"
                | "blockquote"
                | "codeBlock"
        ),
        BAD,
    )?;
    if let Some(marks) = n.get("marks") {
        for m in array(marks)? {
            check(
                matches!(strv(&m["type"]), "bold" | "italic" | "strike" | "code"),
                BAD,
            )?;
        }
    }
    if matches!(
        ty.as_str(),
        "paragraph" | "heading" | "inlineMath" | "blockMath" | "wikiLink"
    ) {
        check(n["attrs"].is_null() || n["attrs"].is_object(), BAD)?;
        let b = strv(&n["attrs"]["blockId"]);
        if b.is_empty()
            || b.len() > 128
            || !b
                .bytes()
                .all(|x| x.is_ascii_alphanumeric() || b"_-".contains(&x))
            || !seen.insert(b.to_owned())
        {
            check(create, BAD)?;
            let b = id();
            seen.insert(b.clone());
            n["attrs"]["blockId"] = json!(b);
        }
    }
    let a = &n["attrs"];
    match ty.as_str() {
        "text" => check(
            n["text"].is_string()
                && !strv(&n["text"]).is_empty()
                && strv(&n["text"]).len() <= 8_000_000,
            BAD,
        )?,
        "heading" => check((1..=6).contains(&number(&a["level"])?), BAD)?,
        "inlineMath" | "blockMath" => {
            text(&a["latex"], 100_000)?;
        }
        "wikiLink" => {
            key(&a["pageId"])?;
            text(&a["label"], 512)?;
            if !matches!(
                strv(&a["relation"]),
                "related" | "depends_on" | "explains" | "extends"
            ) {
                n["attrs"]["relation"] = json!("related")
            }
        }
        "sourceCite" => {
            text(&a["refId"], 2000)?;
            text(&a["sourceId"], 2000)?;
            text(&a["label"], 512)?;
            check(a["locator"].is_null() || a["locator"].is_object(), BAD)?;
            if !a["snapshot"].is_null() {
                text(&a["snapshot"], 2_000_000)?;
            }
        }
        _ => {}
    }
    if let Some(items) = n.get_mut("content") {
        for item in items.as_array_mut().ok_or(BAD)? {
            validate_node(item, create, seen, depth + 1)?;
        }
    }
    Ok(())
}
fn draft(d: &V, create: bool) -> Res<V> {
    let mut v =
        json!({"title":text(&d["title"],240)?.trim(),"domains":d["domains"],"body":d["body"]});
    check(
        array(&d["domains"])?.len() <= 32 && v["body"]["type"] == "doc",
        BAD,
    )?;
    for domain in array(&d["domains"])? {
        text(domain, 80)?;
    }
    if let Some(value) = d.get("personalUnderstanding") {
        check(
            value.is_string() && strv(value).encode_utf16().count() <= 2_000_000,
            BAD,
        )?;
        v["personalUnderstanding"] = value.clone()
    }
    validate_node(&mut v["body"], create, &mut HashSet::new(), 0)?;
    Ok(v)
}
fn linked(page: V) -> V {
    fn walk(n: &V, page: &V, parent: &V, links: &mut Vec<V>) {
        let a = &n["attrs"];
        if n["type"] == "wikiLink" {
            let mut link = json!({"id":format!("{}:{}",strv(&page["id"]),strv(&a["blockId"])),"fromPageId":page["id"],"toPageId":a["pageId"],"relation":a["relation"],"source":"user","status":"accepted"});
            if !parent.is_null() {
                link["fromBlockId"] = parent.clone()
            }
            if !a["toBlockId"].is_null() {
                link["toBlockId"] = a["toBlockId"].clone()
            }
            links.push(link)
        }
        for child in children(n) {
            walk(child, page, a.get("blockId").unwrap_or(parent), links)
        }
    }
    let mut links = vec![];
    walk(&page["body"], &page, &V::Null, &mut links);
    json!({"page":page,"links":links})
}
fn clean_card(v: &V) -> Res<V> {
    let mut c = json!({"title":text(&v["title"],500)?.trim(),"content":text(&v["content"],2_000_000)?.trim(),"origin":v["origin"],"tags":v["tags"]});
    check(
        matches!(strv(&c["origin"]["type"]), "qa" | "quote" | "synthesis"),
        BAD,
    )?;
    for t in array(&c["tags"])? {
        text(t, 200)?;
    }
    for field in ["source", "projectId", "staged"] {
        if let Some(a) = v.get(field) {
            c[field] = a.clone()
        }
    }
    if let Some(s) = v.get("source") {
        text(&s["docId"], 200)?;
        text(&s["docTitle"], 500)?;
        if let Some(fp) = s.get("fingerprint") {
            check(valid(strv(&fp["sha256"])) && number(&fp["size"])? > 0, BAD)?;
        }
    }
    Ok(c)
}
fn cards_input(v: &V) -> Res<Vec<V>> {
    let data = parse(strv(v).as_bytes())?;
    let mut seen = HashSet::new();
    array(&data)?
        .iter()
        .map(|raw| {
            let mut c = clean_card(raw)?;
            check(seen.insert(text(&raw["id"], 200)?), BAD)?;
            for k in ["createdAt", "updatedAt"] {
                number(&raw[k])?;
                c[k] = raw[k].clone()
            }
            c["id"] = raw["id"].clone();
            Ok(c)
        })
        .collect()
}
// One atomic index publishes revisions and cards together. Immutable gzip blobs
// are written first. A failed import never publishes a partial history.
fn index(root: &Path) -> Res<V> {
    let path = root.join("knowledge.json");
    if !path.try_exists().map_err(io_err)? {
        return Ok(json!({"pages":{},"cards":[]}));
    }
    let v = parse(&load(&path, 350_000_000)?)?;
    check(v["pages"].is_object() && v["cards"].is_array(), BAD)?;
    Ok(v)
}
fn read(root: &Path, m: &V) -> Res<V> {
    let h = strv(&m["hash"]);
    check(valid(h), BAD)?;
    let bytes = load(
        &root.join("revisions").join(format!("{h}.gz")),
        PAGE + 65536,
    )?;
    let mut buf = vec![];
    GzDecoder::new(bytes.as_slice())
        .take(PAGE + 1)
        .read_to_end(&mut buf)
        .map_err(io_err)?;
    check(
        buf.len() <= PAGE as usize && hash(&buf) == h,
        "Wiki 版本校验失败。",
    )?;
    let page = parse(&buf)?;
    check(
        page["revision"] == m["revision"] && page["id"] == m["id"],
        BAD,
    )?;
    Ok(page)
}
fn stage(root: &Path, page: &V, validate_only: bool) -> Res<V> {
    let data = page.to_string();
    check(data.len() <= PAGE as usize, "条目过大，请拆分后保存。")?;
    let h = hash(data.as_bytes());
    let meta = json!({"id":page["id"],"revision":page["revision"],"createdAt":page["createdAt"],"updatedAt":page["updatedAt"],"hash":h});
    if !validate_only {
        let mut gz = GzEncoder::new(Vec::new(), Compression::fast());
        gz.write_all(data.as_bytes()).map_err(io_err)?;
        atomic(
            &root.join("revisions").join(format!("{h}.gz")),
            &gz.finish().map_err(io_err)?,
        )?;
        read(root, &meta)?;
    }
    Ok(meta)
}
fn history(root: &Path, idx: &V) -> Res<Vec<V>> {
    let mut out = vec![];
    for rows in idx["pages"].as_object().ok_or(BAD)?.values() {
        let mut prev = 0;
        for (i, m) in array(rows)?.iter().enumerate() {
            let mut p = read(root, m)?;
            let ts = number(&p["updatedAt"])?;
            check(ts >= prev && number(&p["revision"])? == i as u64 + 1, BAD)?;
            prev = ts;
            if let Some(d) = m.get("deletedAt") {
                p["deletedAt"] = d.clone()
            }
            out.push(p);
        }
    }
    Ok(out)
}
fn remap(n: &mut V, links: &HashMap<String, String>, cards: &HashMap<String, String>) {
    if n["type"] == "wikiLink" {
        if let Some(k) = links.get(strv(&n["attrs"]["pageId"])) {
            n["attrs"]["pageId"] = json!(k);
        }
    } else if n["type"] == "sourceCite" {
        let a = &mut n["attrs"];
        if let Ok(r) = parse(strv(&a["refId"]).as_bytes()) {
            if r.get(0) == Some(&json!("card")) {
                if let Some(k) = cards.get(strv(&r[1])) {
                    if a["sourceId"] == r[1] {
                        a["sourceId"] = json!(k)
                    }
                    a["refId"] = json!(json!(["card", k]).to_string());
                }
            }
        }
    }
    if let Some(items) = n.get_mut("content").and_then(V::as_array_mut) {
        for x in items {
            remap(x, links, cards)
        }
    }
}
fn includes(root: &Path, local: &V, history: &[V]) -> Res<bool> {
    if local.is_null() {
        return Ok(false);
    }
    let rows = array(local)?;
    if rows.len() < history.len()
        || rows.last().and_then(|v| v.get("deletedAt"))
            != history.last().and_then(|v| v.get("deletedAt"))
    {
        return Ok(false);
    }
    for (m, p) in rows.iter().zip(history) {
        let mut v = p.clone();
        v.as_object_mut().unwrap().remove("deletedAt");
        if read(root, m)? != v {
            return Ok(false);
        }
    }
    Ok(true)
}
fn import(root: &Path, idx: &mut V, input: &V) -> Res<V> {
    let validate = input["validateOnly"] == true;
    let mut copies = HashMap::new();
    if input.get("cards").is_some() {
        let cards = idx["cards"].as_array_mut().ok_or(BAD)?;
        for mut c in cards_input(&input["cards"])? {
            if cards.iter().any(|e| e["id"] == c["id"] && e != &c) {
                let new = format!("kb_{}", hash(c.to_string().as_bytes()));
                copies.insert(strv(&c["id"]).to_owned(), new.clone());
                c["id"] = json!(new);
            }
            if let Some(old) = cards.iter().find(|e| e["id"] == c["id"]) {
                check(old == &c, BAD)?;
            } else {
                cards.insert(0, c);
            }
        }
    }
    let mut groups: BTreeMap<String, Vec<V>> = BTreeMap::new();
    for p in array(&input["pages"])? {
        let k = key(&p["id"])?;
        let mut clean = draft(p, false)?;
        for field in ["id", "revision", "createdAt", "updatedAt"] {
            clean[field] = p[field].clone()
        }
        if let Some(stamp) = p.get("deletedAt") {
            number(stamp)?;
            clean["deletedAt"] = stamp.clone()
        }
        remap(&mut clean["body"], &HashMap::new(), &copies);
        groups.entry(k.into()).or_default().push(clean);
    }
    let mut conflict = false;
    for (k, rows) in &mut groups {
        rows.sort_by_key(|p| p["revision"].as_u64());
        let mut prev = number(&rows[0]["createdAt"])?;
        for (i, p) in rows.iter().enumerate() {
            check(
                number(&p["revision"])? == i as u64 + 1
                    && p["createdAt"] == rows[0]["createdAt"]
                    && number(&p["updatedAt"])? >= prev
                    && (p.get("deletedAt").is_none() || i + 1 == rows.len()),
                BAD,
            )?;
            prev = number(&p["updatedAt"])?;
        }
        if idx["pages"].get(k).is_some() && !includes(root, &idx["pages"][k], rows)? {
            conflict = true;
        }
    }
    let mut links = HashMap::new();
    if conflict {
        let stamp = hash(&serde_json::to_vec(&groups).map_err(|_| BAD)?);
        for k in groups.keys() {
            let h = hash(format!("{stamp}{k}").as_bytes());
            links.insert(
                k.clone(),
                format!(
                    "wiki_{}-{}-{}-{}-{}",
                    &h[..8],
                    &h[8..12],
                    &h[12..16],
                    &h[16..20],
                    &h[20..32]
                ),
            );
        }
    }
    let mut count = 0;
    for (k, mut rows) in groups {
        let target = links.get(&k).unwrap_or(&k);
        for p in &mut rows {
            p["id"] = json!(target);
            remap(&mut p["body"], &links, &HashMap::new())
        }
        if idx["pages"].get(target).is_some() {
            check(includes(root, &idx["pages"][target], &rows)?, STALE)?;
            continue;
        }
        let mut versions = vec![];
        for mut page in rows {
            let deleted = page.as_object_mut().unwrap().remove("deletedAt");
            let mut m = stage(root, &page, validate)?;
            if let Some(d) = deleted {
                m["deletedAt"] = d
            }
            versions.push(m);
        }
        idx["pages"][target] = V::Array(versions);
        count += 1;
    }
    Ok(json!(if validate { 0 } else { count }))
}
fn head<'a>(pages: &'a mut V, k: &str) -> Res<&'a mut V> {
    pages
        .get_mut(k)
        .and_then(V::as_array_mut)
        .and_then(|v| v.last_mut())
        .ok_or(BAD.into())
}
pub fn apply(root: &Path, op: &str, v: V) -> Res<V> {
    let mut idx = index(root)?;
    let pages = &mut idx["pages"];
    let mut purged = vec![];
    let result = match op {
        "wiki.list" | "wiki.listTrash" => {
            let trash = op == "wiki.listTrash";
            // Only browsing may return an incomplete list. Never fall back to
            // an older revision or relax the checks in history() / exports.
            let partial = !trash && v["allowPartial"].as_bool() == Some(true);
            let mut out = vec![];
            let mut unavailable = vec![];
            for (id, versions) in pages.as_object().ok_or(BAD)? {
                let m = array(versions)?.last().ok_or(BAD)?;
                if m.get("deletedAt").is_some() != trash {
                    continue;
                }
                let p = match read(root, m) {
                    Ok(p) => p,
                    Err(_) if partial => {
                        unavailable.push(json!({"id":id,"revision":m["revision"]}));
                        continue;
                    }
                    Err(err) => return Err(err),
                };
                out.push(if trash {
                    json!({"id":p["id"],"deletedAt":m["deletedAt"],"title":p["title"]})
                } else {
                    linked(p)
                });
            }
            out.sort_by_key(|e| {
                std::cmp::Reverse(if trash {
                    e["deletedAt"].as_u64()
                } else {
                    e["page"]["updatedAt"].as_u64()
                })
            });
            if !unavailable.is_empty() {
                return Ok(json!({"records":out,"unavailable":unavailable}));
            }
            return Ok(V::Array(out));
        }
        "wiki.history" => {
            return Ok(V::Array(
                array(&pages[key(&v)?])?
                    .iter()
                    .rev()
                    .map(|m| json!({"revision":m["revision"],"updatedAt":m["updatedAt"]}))
                    .collect(),
            ));
        }
        "wiki.revision" => {
            return read(
                root,
                array(&pages[key(&v["id"])?])?
                    .iter()
                    .find(|m| m["revision"] == v["revision"])
                    .ok_or(BAD)?,
            );
        }
        "wiki.exportHistory" => return Ok(V::Array(history(root, &idx)?)),
        "wiki.snapshotWithCards" => {
            return Ok(
                json!({"wiki":history(root,&idx)?,"library":{"cards":idx["cards"],"recovered":false}}),
            );
        }
        "wiki.importHistory" => {
            let result = import(root, &mut idx, &v)?;
            if v["validateOnly"] == true {
                return Ok(result);
            }
            result
        }
        "wiki.save" | "wiki.restore" => {
            let k = if v.get("id").is_none() && op == "wiki.save" {
                let k = format!("wiki_{}", id());
                pages[&k] = json!([]);
                k
            } else {
                key(&v["id"])?.to_owned()
            };
            let rows = pages.get_mut(&k).and_then(V::as_array_mut).ok_or(BAD)?;
            let revision = number(&v["expectedRevision"])?;
            check(
                revision == rows.len() as u64
                    && !rows.last().is_some_and(|m| m.get("deletedAt").is_some()),
                STALE,
            )?;
            let mut p = if op == "wiki.restore" {
                draft(
                    &read(
                        root,
                        rows.iter()
                            .find(|r| r["revision"] == v["revision"])
                            .ok_or(BAD)?,
                    )?,
                    false,
                )?
            } else {
                draft(&v["draft"], true)?
            };
            let ts = now().max(
                rows.last()
                    .and_then(|m| m["updatedAt"].as_u64())
                    .unwrap_or(0),
            );
            p["id"] = json!(k);
            p["revision"] = json!(revision + 1);
            p["createdAt"] = json!(
                rows.first()
                    .and_then(|m| m["createdAt"].as_u64())
                    .unwrap_or(ts)
            );
            p["updatedAt"] = json!(ts);
            rows.push(stage(root, &p, false)?);
            linked(p)
        }
        "wiki.trash" => {
            let m = head(pages, key(&v["id"])?)?;
            check(m["revision"] == v["expectedRevision"], STALE)?;
            if m.get("deletedAt").is_none() {
                m["deletedAt"] = json!(now())
            }
            V::Null
        }
        "wiki.recoverTrash" | "wiki.purgeTrash" => {
            let keys = if op == "wiki.purgeTrash" {
                array(&v)?.as_slice()
            } else {
                std::slice::from_ref(&v)
            };
            for item in keys {
                let k = key(&item["id"])?;
                let m = head(pages, k)?;
                check(
                    number(&m["deletedAt"])? == number(&item["deletedAt"])?,
                    STALE,
                )?;
                if op == "wiki.recoverTrash" {
                    m.as_object_mut().unwrap().remove("deletedAt");
                } else {
                    let old = pages.as_object_mut().unwrap().remove(k).ok_or(BAD)?;
                    for m in array(&old)? {
                        let h = strv(&m["hash"]);
                        check(valid(h), BAD)?;
                        purged.push(h.to_string());
                    }
                }
            }
            V::Null
        }
        "knowledge.list" => return Ok(json!({"cards":idx["cards"],"recovered":false})),
        "knowledge.remove" | "knowledge.save" | "knowledge.importCards" => {
            let cards = idx["cards"].as_array_mut().ok_or(BAD)?;
            let mut r = json!({"recovered":false});
            if op == "knowledge.importCards" {
                let input = cards_input(&v)?;
                let count = input.len();
                let mut added = 0;
                for c in input.into_iter().rev() {
                    if !cards.iter().any(|x| x["id"] == c["id"]) {
                        cards.insert(0, c);
                        added += 1;
                    }
                }
                r["added"] = json!(added);
                r["skipped"] = json!(count - added)
            } else if op == "knowledge.remove" {
                text(&v, 200)?;
                cards.retain(|c| c["id"] != v)
            } else {
                let mut c = clean_card(&v)?;
                c["updatedAt"] = json!(now());
                if let Some(k) = v.get("id") {
                    let current = cards.iter_mut().find(|x| x["id"] == *k).ok_or(BAD)?;
                    c["id"] = k.clone();
                    c["createdAt"] = current["createdAt"].clone();
                    *current = c;
                } else {
                    c["id"] = json!(format!("kb_{}", id()));
                    c["createdAt"] = c["updatedAt"].clone();
                    cards.insert(0, c);
                }
            }
            r["cards"] = V::Array(cards.clone());
            r
        }
        _ => return Err("未知资料操作。".into()),
    };
    let raw = idx.to_string();
    check(raw.len() <= 350_000_000, BAD)?;
    atomic(&root.join("knowledge.json"), raw.as_bytes())?;
    for h in purged {
        let _ = fs::remove_file(root.join("revisions").join(format!("{h}.gz")));
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn browsing_isolates_an_unreadable_head_but_snapshots_are_strict() {
        let root = std::env::temp_dir().join(format!("native-wiki-list-{}", id()));
        let save = json!({"expectedRevision":0,"draft":{"title":"A","domains":[],
            "body":{"type":"doc","content":[{"type":"paragraph"}]}}});
        let a = apply(&root, "wiki.save", save.clone()).unwrap();
        let b = apply(&root, "wiki.save", save.clone()).unwrap();
        let key = &a["page"]["id"];
        let mut edit = save;
        edit["id"] = key.clone();
        edit["expectedRevision"] = json!(1);
        edit["draft"]["title"] = json!("Updated");
        apply(&root, "wiki.save", edit).unwrap();
        let idx = index(&root).unwrap();
        let h = strv(&idx["pages"][strv(key)][1]["hash"]);
        let path = root.join("revisions").join(format!("{h}.gz"));
        let original = std::fs::read(&path).unwrap();
        std::fs::write(&path, b"unreadable").unwrap();
        let browse = json!({"allowPartial":true});
        let result = apply(&root, "wiki.list", browse.clone()).unwrap();
        assert_eq!(result["records"], json!([b]));
        assert_eq!(result["unavailable"], json!([{"id":key,"revision":2}]));
        for op in ["wiki.list", "wiki.snapshotWithCards", "wiki.exportHistory"] {
            assert!(apply(&root, op, V::Null).is_err());
        }
        std::fs::write(path, original).unwrap();
        let list = apply(&root, "wiki.list", browse).unwrap();
        assert_eq!(list.as_array().unwrap().len(), 2);
        let history = apply(&root, "wiki.exportHistory", V::Null).unwrap();
        assert_eq!(history.as_array().unwrap().len(), 3);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn version_rollback_trash_and_atomic_import() {
        let root = std::env::temp_dir().join(format!("native-library-{}", id()));
        let other = root.join("blank");
        let save = json!({"expectedRevision":0,"draft":{"title":"Experiment","body":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"inlineMath","attrs":{"latex":"x^2"}}]}]},"domains":[]}});
        let original = apply(&root, "wiki.save", save.clone()).unwrap();
        let k = &original["page"]["id"];
        let mut updated = save;
        updated["id"] = k.clone();
        updated["draft"]["title"] = json!("Updated");
        assert!(apply(&root, "wiki.save", updated.clone()).is_err());
        updated["expectedRevision"] = json!(1);
        apply(&root, "wiki.save", updated).unwrap();
        let restored = apply(
            &root,
            "wiki.restore",
            json!({"id":k,"expectedRevision":2,"revision":1}),
        )
        .unwrap();
        assert_eq!(restored["page"]["revision"], 3);
        assert_eq!(restored["page"]["title"], "Experiment");
        apply(&root, "wiki.trash", json!({"id":k,"expectedRevision":3})).unwrap();
        let input = apply(&root, "wiki.snapshotWithCards", V::Null).unwrap();
        let pages = &input["wiki"];
        let card = json!({"id":"kb_test","title":"Test","tags":[],"content":"A","origin":{"type":"quote"},"createdAt":1,"updatedAt":2});
        let mut archive =
            json!({"pages":pages,"cards":json!([card]).to_string(),"validateOnly":true});
        apply(&other, "wiki.importHistory", archive.clone()).unwrap();
        assert!(!other.exists());
        archive["validateOnly"] = json!(false);
        let mut invalid = archive.clone();
        invalid["pages"][1]["revision"] = json!(5);
        assert!(apply(&other, "wiki.importHistory", invalid).is_err());
        assert!(array(&index(&other).unwrap()["cards"]).unwrap().is_empty());
        assert_eq!(
            apply(&other, "wiki.importHistory", archive.clone()).unwrap(),
            1
        );
        assert_eq!(apply(&other, "wiki.importHistory", archive).unwrap(), 0);
        assert_eq!(
            apply(&other, "wiki.exportHistory", V::Null).unwrap(),
            *pages
        );
        let deleted = apply(&other, "wiki.listTrash", V::Null).unwrap();
        apply(&other, "wiki.recoverTrash", deleted[0].clone()).unwrap();
        let rows = apply(&other, "wiki.list", V::Null).unwrap();
        assert_eq!(rows[0]["page"]["body"], original["page"]["body"]);
        assert_eq!(array(&index(&other).unwrap()["cards"]).unwrap().len(), 1);
        fs::remove_dir_all(root).unwrap();
    }
}
