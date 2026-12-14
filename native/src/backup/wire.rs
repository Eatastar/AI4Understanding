//! A JS string can contain an unpaired UTF-16 code unit, notably when a
//! historical model input was cut at a fixed offset. Its JSON escape is
//! lossless in the reader but cannot be represented in a Rust String.
//! Preserve the original compact record array in this case. The Rust side
//! still parses every file descriptor and validates attachments normally.
use super::{BAD, Res, V, check, parse};
use serde_json::value::RawValue;
use std::collections::BTreeMap;

pub(super) type RawRecords = Option<Box<RawValue>>;
type Fields<'a> = BTreeMap<String, &'a RawValue>;

fn object_except(fields: Fields<'_>, skip: &str) -> Res<V> {
    let mut value = V::Object(Default::default());
    for (k, raw) in fields {
        if k != skip {
            value[k] = parse(raw.get().as_bytes())?;
        }
    }
    Ok(value)
}

pub(super) fn decode(bytes: &[u8], snapshot: bool) -> Res<(V, RawRecords)> {
    if let Ok(value) = parse(bytes) {
        return Ok((value, None));
    }
    let (mut outer, body) = if snapshot {
        let fields: Fields = serde_json::from_slice(bytes).map_err(|_| BAD)?;
        let meta = *fields.get("metadata").ok_or(BAD)?;
        (object_except(fields, "metadata")?, meta.get().as_bytes())
    } else {
        (V::Null, bytes)
    };
    let fields: Fields = serde_json::from_slice(body).map_err(|_| BAD)?;
    let raw = *fields.get("records").ok_or(BAD)?;
    let mut meta = object_except(fields, "records")?;
    check(meta["schemaVersion"] == 2, BAD)?;
    let records: Vec<&RawValue> = serde_json::from_str(raw.get()).map_err(|_| BAD)?;
    let mut documents = Vec::new();
    for row in records {
        let fields: Fields = serde_json::from_str(row.get()).map_err(|_| BAD)?;
        let kind: &str =
            serde_json::from_str(fields.get("kind").ok_or(BAD)?.get()).map_err(|_| BAD)?;
        if kind == "document" {
            documents.push(parse(row.get().as_bytes())?);
        }
    }
    meta["records"] = V::Array(documents);
    let value = if snapshot {
        outer["metadata"] = meta;
        outer
    } else {
        meta
    };
    Ok((value, Some(raw.to_owned())))
}

pub(super) fn encode_metadata(mut meta: V, raw: RawRecords) -> Res<String> {
    let Some(records) = raw else {
        return Ok(meta.to_string());
    };
    let fields = meta.as_object_mut().ok_or(BAD)?;
    fields.remove("records");
    check(!fields.is_empty(), BAD)?;
    let mut out = meta.to_string();
    out.pop();
    out.push_str(",\"records\":");
    out.push_str(records.get());
    out.push('}');
    Ok(out)
}
