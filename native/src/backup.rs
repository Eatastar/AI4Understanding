use crate::store::*;
use base64::{Engine, engine::general_purpose::STANDARD as B64};
use serde_json::{Value as V, json};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    fs::{self, File},
    io::Write,
    path::PathBuf,
    time::Instant,
};
const MAX: u64 = 350_000_000;
const BAD: &str = "备份或附件无效，旧备份已保留。";
const VERSION: &str = "rust-native-0.2";
mod wire;
use wire::{RawRecords, decode, encode_metadata};
fn name_parts(name: &str) -> Option<(u64, &str, bool)> {
    let (ts, rest) = name.split_once('-')?;
    if ts.len() != 13 || !ts.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let linked = rest.ends_with(".linked.snapshot.json");
    let h = rest.strip_suffix(if linked {
        ".linked.snapshot.json"
    } else {
        ".snapshot.json"
    })?;
    if !valid(h) {
        return None;
    }
    Some((ts.parse().ok()?, h, linked))
}
fn validate(meta: &V, files: &[V], shared: bool, raw: &RawRecords) -> Res<()> {
    let docs = match number(&meta["schemaVersion"])? {
        1 => {
            let conv = array(&meta["conversations"])?;
            check(!conv.is_empty(), BAD)?;
            conv.iter()
                .flat_map(|c| c["documents"].as_array().into_iter().flatten())
                .collect::<Vec<_>>()
        }
        2 => {
            check(!array(&meta["conversationIds"])?.is_empty(), BAD)?;
            array(&meta["records"])?
                .iter()
                .filter(|r| r["kind"] == "document")
                .map(|r| &r["data"])
                .collect()
        }
        _ => return Err(BAD.into()),
    };
    check(
        meta.get("documentFiles").is_none() && docs.len() <= 10000,
        BAD,
    )?;
    let mut expected = HashMap::new();
    for d in docs {
        let id = strv(&d["id"]);
        let size = number(&d["size"])?;
        check(
            !id.is_empty()
                && id.len() <= 800
                && size <= MAX_FILE
                && expected.insert(id, size).is_none(),
            BAD,
        )?;
    }
    if let Some(rows) = meta.get("readingPositions") {
        let mut seen = HashSet::new();
        for row in array(rows)? {
            let id = strv(&row["documentId"]);
            check(
                expected.contains_key(id) && seen.insert(id) && row["position"].is_object(),
                BAD,
            )?;
        }
    }
    if let Some(rows) = meta.get("linkedOriginals") {
        // Large jobs may declare reference-only originals before streaming.
        // Consume each ID once so it cannot also arrive as a binary attachment.
        check(!array(rows)?.is_empty(), BAD)?;
        for f in array(rows)? {
            check(
                f.as_object().is_some_and(|o| o.len() == 3)
                    && valid(strv(&f["hash"]))
                    && number(&f["size"])? > 0
                    && expected.remove(strv(&f["documentId"])) == f["size"].as_u64(),
                BAD,
            )?;
        }
    }
    let mut size = meta.to_string().len() as u64 + 64;
    if let Some(records) = raw {
        size = size - meta["records"].to_string().len() as u64 + records.get().len() as u64;
    }
    for f in files {
        let n = number(&f["size"])?;
        check(
            expected.remove(strv(&f["documentId"])) == Some(n)
                && (!shared || valid(strv(&f["hash"]))),
            BAD,
        )?;
        size += n.div_ceil(3) * 4 + 64 + f["documentId"].to_string().len() as u64;
    }
    check(expected.is_empty() && size <= MAX, BAD)
}
struct Pending {
    path: PathBuf,
    file: Option<File>,
    n: u64,
    sha: Sha256,
}
impl Drop for Pending {
    fn drop(&mut self) {
        self.file.take();
        let _ = fs::remove_file(&self.path);
    }
}
struct Job {
    id: String,
    meta: V,
    raw: RawRecords,
    files: Vec<V>,
    next: usize,
    stored: Vec<V>,
    pending: Option<Pending>,
    baseline: bool,
    upgrade: bool,
    updated: Instant,
}
impl Job {
    fn file(&self) -> Res<&V> {
        self.files.get(self.next).ok_or(BAD.into())
    }
    fn check_index(&self, v: &V) -> Res<()> {
        check(number(&v["index"])? == self.next as u64, BAD)
    }
    fn empty(&mut self, b: &Backups) -> Res<()> {
        while self.next < self.files.len() && self.file()?["size"] == 0 {
            let h = hash(&[]);
            atomic(&b.asset(&h)?, &[])?;
            self.record(h, false)?;
        }
        Ok(())
    }
    fn record(&mut self, h: String, linked: bool) -> Res<()> {
        let f = self.file()?;
        let d = json!({"documentId":f["documentId"],"size":f["size"],"hash":h});
        if linked {
            if self.meta.get("linkedOriginals").is_none() {
                self.meta["linkedOriginals"] = json!([])
            }
            self.meta["linkedOriginals"]
                .as_array_mut()
                .ok_or(BAD)?
                .push(d);
        } else {
            self.stored.push(d)
        }
        self.next += 1;
        Ok(())
    }
    fn append(&mut self, b: &Backups, data: &[u8]) -> Res<()> {
        let n = number(&self.file()?["size"])?;
        check(!data.is_empty() && data.len() <= 262144, BAD)?;
        if self.pending.is_none() {
            let path = b.dir.join(format!(".pending-{}", self.id));
            let f = File::create_new(&path).map_err(io_err)?;
            self.pending = Some(Pending {
                path,
                file: Some(f),
                n: 0,
                sha: Sha256::new(),
            });
        }
        let p = self.pending.as_mut().unwrap();
        p.n += data.len() as u64;
        check(p.n <= n, BAD)?;
        p.file.as_mut().unwrap().write_all(data).map_err(io_err)?;
        p.sha.update(data);
        if p.n == n {
            let mut p = self.pending.take().unwrap();
            p.file.take().unwrap().sync_all().map_err(io_err)?;
            let h = format!("{:x}", p.sha.clone().finalize());
            let dest = b.asset(&h)?;
            if verify(&dest, n, &h).is_err() {
                fs::rename(&p.path, &dest).map_err(io_err)?;
                verify(&dest, n, &h)?;
            }
            self.record(h, false)?;
            self.empty(b)?;
        }
        Ok(())
    }
}
pub struct Backups {
    dir: PathBuf,
    job: Option<Job>,
}
impl Backups {
    pub fn new(dir: PathBuf) -> std::io::Result<Self> {
        fs::create_dir_all(dir.join("Attachments"))?;
        for item in fs::read_dir(&dir)?.flatten() {
            let name = item.file_name().to_string_lossy().into_owned();
            if name.starts_with(".pending-") && name.len() == 45 && item.file_type()?.is_file() {
                let _ = fs::remove_file(item.path());
            }
        }
        Ok(Self { dir, job: None })
    }
    fn asset(&self, h: &str) -> Res<PathBuf> {
        check(valid(h), BAD)?;
        Ok(self.dir.join("Attachments").join(format!("{h}.bin")))
    }
    fn protected(&self) -> Res<Vec<String>> {
        let path = self.dir.join("_baselines.json");
        if !path.try_exists().map_err(io_err)? {
            return Ok(vec![]);
        }
        let v = parse(&load(&path, 8192)?)?;
        array(&v)?
            .iter()
            .map(|s| {
                let key = strv(s);
                check(name_parts(key).is_some(), BAD)?;
                Ok(key.to_string())
            })
            .collect()
    }
    fn list(&self) -> Res<Vec<V>> {
        let protected = self.protected()?;
        let mut out = vec![];
        for ent in fs::read_dir(&self.dir).map_err(io_err)? {
            let ent = ent.map_err(io_err)?;
            let name = ent.file_name().to_string_lossy().into_owned();
            let Some((ts, _, linked)) = name_parts(&name) else {
                continue;
            };
            check(ent.file_type().map_err(io_err)?.is_file(), BAD)?;
            out.push(json!({"id":name,"createdAt":ts,"size":ent.metadata().map_err(io_err)?.len(),"sharedAttachments":true,"linkedOriginals":linked,"baseline":protected.contains(&name)}));
        }
        out.sort_by_key(|e| std::cmp::Reverse(e["createdAt"].as_u64()));
        Ok(out)
    }
    fn manifest(&self, name: &str) -> Res<(V, RawRecords)> {
        let (_, h, linked) = name_parts(name).ok_or(BAD)?;
        let data = load(&self.dir.join(name), MAX)?;
        check(hash(&data) == h, BAD)?;
        let (snap, raw) = decode(&data, true)?;
        check(
            snap["format"] == "shared-attachments-v1"
                && linked == snap["metadata"].get("linkedOriginals").is_some(),
            BAD,
        )?;
        validate(&snap["metadata"], array(&snap["files"])?, true, &raw)?;
        Ok((snap, raw))
    }
    fn read(&self, name: &str) -> Res<V> {
        let (mut snap, raw) = self.manifest(name)?;
        let mut text = encode_metadata(snap["metadata"].take(), raw)?;
        let files = array(&snap["files"])?;
        if !files.is_empty() {
            text.pop();
            text.push_str(",\"documentFiles\":[");
            for (i, f) in files.iter().enumerate() {
                let h = strv(&f["hash"]);
                let bytes = checked_bytes(&self.asset(h)?, number(&f["size"])?, h)?;
                if i > 0 {
                    text.push(',')
                }
                text.push_str(&format!("{{\"documentId\":{},\"data\":\"", f["documentId"]));
                B64.encode_string(&bytes, &mut text);
                text.push_str("\"}");
            }
            text.push_str("]}");
        }
        Ok(V::String(text))
    }
    fn collect(&self) -> Res<()> {
        if self.job.is_some() {
            return Ok(());
        }
        let mut keep = HashSet::new();
        for e in self.list()? {
            for f in array(&self.manifest(strv(&e["id"]))?.0["files"])? {
                keep.insert(strv(&f["hash"]).to_string());
            }
        }
        for item in fs::read_dir(self.dir.join("Attachments")).map_err(io_err)? {
            let entry = item.map_err(io_err)?;
            let name = entry.file_name().to_string_lossy().into_owned();
            if let Some(h) = name.strip_suffix(".bin") {
                if valid(h) && !keep.contains(h) && entry.file_type().map_err(io_err)?.is_file() {
                    fs::remove_file(entry.path()).map_err(io_err)?;
                }
            }
        }
        Ok(())
    }
    fn commit(&self, job: Job) -> Res<V> {
        check(
            job.pending.is_none() && job.next == job.files.len(),
            "备份附件不完整，已保留旧备份。",
        )?;
        validate(&job.meta, &job.stored, true, &job.raw)?;
        for f in &job.stored {
            let h = strv(&f["hash"]);
            verify(&self.asset(h)?, number(&f["size"])?, h)?
        }
        let linked = job.meta.get("linkedOriginals").is_some();
        let meta = encode_metadata(job.meta, job.raw)?;
        let files = serde_json::to_string(&job.stored).map_err(|_| BAD)?;
        let data =
            format!(r#"{{"format":"shared-attachments-v1","metadata":{meta},"files":{files}}}"#);
        check(data.len() <= MAX as usize, BAD)?;
        let prev = self.list()?;
        let ts = now().max(
            prev.first()
                .and_then(|e| e["createdAt"].as_u64())
                .unwrap_or(0)
                + 1,
        );
        let suffix = if linked {
            "linked.snapshot.json"
        } else {
            "snapshot.json"
        };
        let tail = format!("-{}.{}", hash(data.as_bytes()), suffix);
        let name = if let Some(e) = prev
            .first()
            .filter(|e| strv(&e["id"]).ends_with(&tail) && self.manifest(strv(&e["id"])).is_ok())
        {
            strv(&e["id"]).to_owned()
        } else {
            let name = format!("{ts}{tail}");
            atomic(&self.dir.join(&name), data.as_bytes())?;
            self.manifest(&name)?;
            name
        };
        if job.baseline || job.upgrade {
            let mut p = self.protected()?;
            p.retain(|k| k != &name);
            p.insert(0, name.clone());
            p.truncate(8);
            atomic(
                &self.dir.join("_baselines.json"),
                json!(p).to_string().as_bytes(),
            )?;
        }
        if job.upgrade {
            atomic(&self.dir.join("_version"), VERSION.as_bytes())?
        }
        let entries = self.list()?;
        let mut removed = false;
        // Rotate full and reference-only snapshots separately. Never let a new
        // reference-only backup evict a full recovery point.
        for entry in entries
            .iter()
            .filter(|e| e["baseline"] == false && e["linkedOriginals"] == linked)
            .skip(5)
        {
            if fs::remove_file(self.dir.join(strv(&entry["id"]))).is_ok() {
                removed = true
            }
        }
        if removed {
            let _ = self.collect();
        }
        entries
            .into_iter()
            .find(|e| e["id"] == name)
            .ok_or(BAD.into())
    }
    fn legacy(&self, v: V, baseline: bool) -> Res<V> {
        let (mut meta, raw) = decode(strv(&v).as_bytes(), false)?;
        let docs = meta
            .as_object_mut()
            .ok_or(BAD)?
            .remove("documentFiles")
            .unwrap_or(json!([]));
        let mut stored = vec![];
        for doc in array(&docs)? {
            let data = B64.decode(strv(&doc["data"])).map_err(|_| BAD)?;
            check(data.len() as u64 <= MAX_FILE, BAD)?;
            let h = hash(&data);
            atomic(&self.asset(&h)?, &data)?;
            stored.push(json!({"documentId":doc["documentId"],"size":data.len(),"hash":h}));
        }
        self.commit(Job {
            id: id(),
            meta,
            raw,
            files: vec![],
            next: 0,
            stored,
            pending: None,
            baseline,
            upgrade: false,
            updated: Instant::now(),
        })
    }
    pub fn apply(&mut self, op: &str, v: V) -> Res<V> {
        if self
            .job
            .as_ref()
            .is_some_and(|j| j.updated.elapsed().as_secs() > 120)
        {
            self.job.take();
            let _ = self.collect();
        }
        match op {
            "list" => return Ok(V::Array(self.list()?)),
            "read" => return self.read(strv(&v)),
            "upgradeNeeded" => {
                return Ok(json!(
                    fs::read_to_string(self.dir.join("_version"))
                        .ok()
                        .as_deref()
                        != Some(VERSION)
                ));
            }
            "abort" => {
                if v.is_null() || self.job.as_ref().is_some_and(|j| j.id == v) {
                    self.job.take();
                    let _ = self.collect();
                }
                return Ok(V::Null);
            }
            "remove" | "write" | "baseline" | "begin" => {
                check(self.job.is_none(), "另一份备份正在写入。")?;
                if op == "remove" {
                    let key = strv(&v);
                    check(name_parts(key).is_some(), BAD)?;
                    fs::remove_file(self.dir.join(key)).map_err(io_err)?;
                    return Ok(json!({"cleanupPending":self.collect().is_err()}));
                }
                if op != "begin" {
                    return self.legacy(v, op == "baseline");
                }
                let (meta, raw) = decode(strv(&v["metadata"]).as_bytes(), false)?;
                let files = array(&v["files"])?.clone();
                validate(&meta, &files, false, &raw)?;
                let mut job = Job {
                    id: id(),
                    meta,
                    raw,
                    files,
                    next: 0,
                    stored: vec![],
                    pending: None,
                    baseline: v["baseline"] == true,
                    upgrade: v["upgrade"] == true,
                    updated: Instant::now(),
                };
                job.empty(self)?;
                let result = json!(job.id);
                self.job = Some(job);
                return Ok(result);
            }
            _ => {}
        }
        let key = if op == "finish" {
            strv(&v)
        } else {
            strv(&v["id"])
        };
        check(
            self.job.as_ref().is_some_and(|j| j.id == key),
            "备份任务不存在。",
        )?;
        let mut job = self.job.take().unwrap();
        if op == "finish" {
            return self.commit(job);
        }
        job.updated = Instant::now();
        job.check_index(&v)?;
        let mut result = V::Null;
        match op {
            "append" => {
                let bytes = B64.decode(strv(&v["data"])).map_err(|_| BAD)?;
                job.append(self, &bytes)?;
            }
            "reuse" | "reference" => {
                let h = strv(&v["hash"]);
                check(job.pending.is_none() && valid(h), BAD)?;
                let f = job.file()?;
                if op == "reuse" {
                    let found = verify(&self.asset(h)?, number(&f["size"])?, h).is_ok();
                    result = json!(found);
                    if found {
                        job.record(h.to_owned(), false)?
                    }
                } else {
                    job.record(h.to_owned(), true)?
                }
                job.empty(self)?;
            }
            _ => return Err(BAD.into()),
        }
        self.job = Some(job);
        Ok(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reading_positions_preserve_the_original_binary_float() {
        for n in 1..2_000 {
            let x = f64::from(n) / 1_999.0;
            let row = json!({"pageOffset":x,"zoom":1.0+x});
            assert_eq!(parse(row.to_string().as_bytes()).unwrap(), row);
        }
    }
    #[test]
    fn legacy_js_input_is_lossless_in_shared_and_complete_backups() {
        let d = std::env::temp_dir().join(format!("AI4U-migrate-test-{}", id()));
        fs::create_dir(&d).unwrap();
        let mut b = Backups::new(d.clone()).unwrap();
        let rows = r#"[{"kind":"input","data":{"content":"a\ud83d b\udc00 c\\udabc \ud83d\ude04"}},{"kind":"document","data":{"id":"x","size":4}}]"#;
        let meta = format!(r#"{{"schemaVersion":2,"conversationIds":["test"],"records":{rows}}}"#);
        assert!(parse(meta.as_bytes()).is_err());
        let begin = json!({"metadata":meta,"files":[{"documentId":"x","size":4}]});
        let job = b.apply("begin", begin.clone()).unwrap();
        b.apply("append", json!({"id":job,"index":0,"data":"YWJjZA=="}))
            .unwrap();
        let first = b.apply("finish", job).unwrap();
        let full = b.apply("read", first["id"].clone()).unwrap();
        assert!(strv(&full).contains(rows));
        assert!(strv(&full).contains("YWJjZA=="));
        let again = b.apply("baseline", full.clone()).unwrap();
        assert_eq!(full, b.apply("read", again["id"].clone()).unwrap());
        let mut wrong = begin;
        wrong["files"][0]["size"] = json!(3);
        assert!(b.apply("begin", wrong).is_err());
        assert!(
            b.apply("write", json!(meta.replace(r"\ud83d", r"\uXaaa")))
                .is_err()
        );
        assert!(b.apply("write", json!(meta)).is_err());
        fs::remove_dir_all(d).unwrap();
    }
    #[test]
    fn large_declared_references_do_not_consume_the_binary_budget() {
        let n = 126 * 1024 * 1024;
        let meta = json!({
            "schemaVersion": 1,
            "conversations": [{"documents":[{"id":"a","size":n},{"id":"b","size":n},{"id":"c","size":4}]}],
            "linkedOriginals": [
                {"documentId":"a","size":n,"hash":hash(b"reference a")},
                {"documentId":"b","size":n,"hash":hash(b"reference b")}
            ]
        });
        let binary = json!({"documentId":"c","size":4});
        let files = [binary.clone()];
        validate(&meta, &files, false, &None).unwrap();
        assert!(validate(&meta, &[], false, &None).is_err());
        assert!(validate(&meta, &[binary.clone(), json!({"documentId":"a","size":n})], false, &None).is_err());
        let mut invalid = meta.clone();
        invalid["linkedOriginals"][0]["hash"] = json!("not-a-digest");
        assert!(validate(&invalid, &files, false, &None).is_err());
        let mut full = meta.clone();
        full.as_object_mut().unwrap().remove("linkedOriginals");
        assert!(validate(&full, &[binary.clone(), json!({"documentId":"a","size":n}), json!({"documentId":"b","size":n})], false, &None).is_err());

        let d = std::env::temp_dir().join(format!("AI4U-linked-test-{}", id()));
        fs::create_dir(&d).unwrap();
        let mut b = Backups::new(d.clone()).unwrap();
        let key = b.apply("begin", json!({"metadata":meta.to_string(),"files":[binary],"upgrade":true})).unwrap();
        b.apply("append", json!({"id":key,"index":0,"data":"YWJjZA=="})).unwrap();
        let entry = b.apply("finish", key).unwrap();
        let result = b.apply("read", entry["id"].clone()).unwrap();
        let restored = parse(strv(&result).as_bytes()).unwrap();
        assert_eq!(restored["linkedOriginals"], meta["linkedOriginals"]);
        assert_eq!(restored["documentFiles"][0]["data"], "YWJjZA==");
        assert_eq!(b.apply("upgradeNeeded", V::Null).unwrap(), false);
        fs::remove_dir_all(d).unwrap();
    }
    #[test]
    fn interrupted_or_corrupt_files_never_export_a_partial_snapshot() {
        let d = std::env::temp_dir().join(format!("AI4U-test-{}", id()));
        let mut b = Backups::new(d.clone()).unwrap();
        let meta = json!({"schemaVersion":2,"conversationIds":["test"],"records":[{"kind":"document","data":{"id":"x","size":4}}],"readingPositions":[{"documentId":"x","position":{"pageIndex":2}}]});
        let begin = json!({"metadata":meta.to_string(),"files":[{"documentId":"x","size":4}]});
        let key = b.apply("begin", begin.clone()).unwrap();
        b.apply("append", json!({"id":key,"index":0,"data":"YWJjZA=="}))
            .unwrap();
        let entry = b.apply("finish", key).unwrap();
        let next = b.apply("begin", begin.clone()).unwrap();
        b.apply("append", json!({"id":next,"index":0,"data":"YQ=="}))
            .unwrap();
        assert!(b.apply("finish", next).is_err());
        assert_eq!(b.list().unwrap().len(), 1);
        let export = b.apply("read", entry["id"].clone()).unwrap();
        assert_eq!(
            parse(strv(&export).as_bytes()).unwrap()["documentFiles"][0]["data"],
            "YWJjZA=="
        );
        let file = b.asset(&hash(b"abcd")).unwrap();
        atomic(&file, b"abce").unwrap();
        assert!(b.apply("read", entry["id"].clone()).is_err());
        let next = b.apply("begin", begin).unwrap();
        assert_eq!(
            b.apply("reuse", json!({"id":next,"index":0,"hash":hash(b"abcd")}))
                .unwrap(),
            false
        );
        b.apply(
            "reference",
            json!({"id":next,"index":0,"hash":hash(b"abcd")}),
        )
        .unwrap();
        let item = b.apply("finish", next).unwrap();
        assert_eq!(item["linkedOriginals"], true);
        assert_eq!(b.list().unwrap().len(), 2);
        assert!(b.read("../outside.json").is_err());
        fs::remove_dir_all(d).unwrap();
    }
}
