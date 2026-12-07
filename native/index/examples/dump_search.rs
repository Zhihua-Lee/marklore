//! Dumps search results as JSON for a corpus and a queries file, for
//! byte-for-byte comparison with desktop/note-search.mjs and desktop/link-index.mjs.
//!   cargo run --release --no-default-features --example dump_search -- <corpus-dir> <queries-file>

use marklore_index::search::{bare_name, rank, search_note, Found, Hit, Part};
use marklore_index::store::{read_note, Loaded, Store};
use std::collections::HashMap;
use std::fmt::Write as _;
use std::path::{Path, PathBuf};

fn cmp_utf16(a: &str, b: &str) -> std::cmp::Ordering {
    a.encode_utf16().cmp(b.encode_utf16())
}

fn collect_md(root: &Path, dir: &Path, out: &mut Vec<(String, PathBuf)>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_dir() {
            collect_md(root, &p, out);
        } else if p
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| e.eq_ignore_ascii_case("md"))
        {
            let rel = p
                .strip_prefix(root)
                .unwrap()
                .iter()
                .map(|c| c.to_string_lossy().into_owned())
                .collect::<Vec<_>>()
                .join("/");
            out.push((rel, p));
        }
    }
}

fn push_escaped_char(out: &mut String, c: char) {
    match c {
        '"' => out.push_str("\\\""),
        '\\' => out.push_str("\\\\"),
        '\u{0008}' => out.push_str("\\b"),
        '\u{000c}' => out.push_str("\\f"),
        '\n' => out.push_str("\\n"),
        '\r' => out.push_str("\\r"),
        '\t' => out.push_str("\\t"),
        c if (c as u32) < 0x20 => {
            let _ = write!(out, "\\u{:04x}", c as u32);
        }
        c => out.push(c),
    }
}

fn push_json_str(out: &mut String, s: &str) {
    out.push('"');
    for c in s.chars() {
        push_escaped_char(out, c);
    }
    out.push('"');
}

fn push_json_utf16(out: &mut String, u: &[u16]) {
    out.push('"');
    for item in std::char::decode_utf16(u.iter().copied()) {
        match item {
            Ok(c) => push_escaped_char(out, c),
            Err(e) => {
                let _ = write!(out, "\\u{:04x}", e.unpaired_surrogate());
            }
        }
    }
    out.push('"');
}

fn push_part(out: &mut String, (text, hit): &Part) {
    out.push('[');
    push_json_utf16(out, text);
    out.push(',');
    out.push_str(if *hit { "true" } else { "false" });
    out.push(']');
}

fn push_hit(out: &mut String, h: &Hit) {
    out.push_str("{\"line\":");
    let _ = write!(out, "{}", h.line);
    out.push_str(",\"column\":");
    let _ = write!(out, "{}", h.column);
    out.push_str(",\"section\":");
    push_json_str(out, &h.section);
    out.push_str(",\"heading\":");
    out.push_str(if h.heading { "true" } else { "false" });
    out.push_str(",\"snippet\":[");
    for (i, p) in h.snippet.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        push_part(out, p);
    }
    out.push_str("]}");
}

fn push_found(out: &mut String, rel_path: &str, name: &str, f: &Found) {
    out.push_str("{\"path\":");
    push_json_str(out, rel_path);
    out.push_str(",\"name\":");
    push_json_str(out, name);
    out.push_str(",\"title\":");
    match &f.title {
        Some(t) => push_json_str(out, t),
        None => out.push_str("null"),
    }
    out.push_str(",\"nameHit\":");
    out.push_str(if f.name_hit { "true" } else { "false" });
    out.push_str(",\"count\":");
    let _ = write!(out, "{}", f.count);
    out.push_str(",\"hits\":[");
    for (i, h) in f.hits.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        push_hit(out, h);
    }
    out.push_str("]}");
}

fn main() {
    let mut args = std::env::args().skip(1);
    let corpus_dir = PathBuf::from(args.next().expect("corpus-dir"));
    let queries_file = PathBuf::from(args.next().expect("queries-file"));

    let mut files = Vec::new();
    collect_md(&corpus_dir, &corpus_dir, &mut files);
    files.sort_by(|a, b| cmp_utf16(&a.0, &b.0));

    let mut notes = Vec::with_capacity(files.len());
    let mut rel_by_abs: HashMap<String, String> = HashMap::with_capacity(files.len());
    let mut store = Store::default();
    let mut loaded: Vec<Loaded> = Vec::with_capacity(files.len());

    for (rel, abs) in &files {
        let abs_str = abs.to_string_lossy().into_owned();
        let name = abs
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        let raw = std::fs::read_to_string(abs).expect("read note");
        let text = raw.strip_prefix('\u{feff}').unwrap_or(&raw).to_string();
        let lower = text.to_lowercase();
        let bare = bare_name(&name);
        rel_by_abs.insert(abs_str.clone(), rel.clone());
        loaded.push(read_note(&abs_str, false, None));
        notes.push((rel.clone(), name, bare, text, lower));
    }
    store.apply(loaded);

    let queries_raw = std::fs::read_to_string(&queries_file).expect("read queries");
    let mut queries: Vec<(usize, usize, Vec<String>)> = Vec::new();
    for line in queries_raw.lines() {
        if line.is_empty() {
            continue;
        }
        let mut parts = line.split('\t');
        let max_notes: usize = parts.next().unwrap().parse().expect("max_notes");
        let max_hits: usize = parts.next().unwrap().parse().expect("max_hits");
        let terms: Vec<String> = parts
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .collect();
        queries.push((max_notes, max_hits, terms));
    }

    let mut out = String::new();
    out.push('[');
    for (qi, (max_notes, max_hits, terms)) in queries.iter().enumerate() {
        if qi > 0 {
            out.push(',');
        }
        out.push_str("{\"terms\":[");
        for (ti, t) in terms.iter().enumerate() {
            if ti > 0 {
                out.push(',');
            }
            push_json_str(&mut out, t);
        }
        out.push_str("],\"maxNotes\":");
        let _ = write!(out, "{max_notes}");
        out.push_str(",\"maxHits\":");
        let _ = write!(out, "{max_hits}");
        out.push_str(",\"perFile\":[");
        for (fi, (rel, name, bare, text, lower)) in notes.iter().enumerate() {
            if fi > 0 {
                out.push(',');
            }
            out.push_str("{\"path\":");
            push_json_str(&mut out, rel);
            out.push_str(",\"rank\":");
            match rank(bare, lower, terms) {
                Some(score) => {
                    let _ = write!(out, "{score}");
                }
                None => out.push_str("null"),
            }
            out.push_str(",\"found\":");
            match search_note(name, text, lower, terms, *max_hits) {
                Some(f) => push_found(&mut out, rel, name, &f),
                None => out.push_str("null"),
            }
            out.push('}');
        }
        out.push_str("],\"store\":{\"size\":");
        let _ = write!(out, "{}", store.notes.len());
        if terms.is_empty() {
            out.push_str(",\"total\":0,\"candidates\":[],\"hits\":[]}}");
            continue;
        }
        let (total, ranked) = store.rank(terms, *max_notes);
        let mut candidates: Vec<(&str, &str, &str, u32)> = ranked
            .into_iter()
            .map(|(n, score)| {
                let rel = rel_by_abs.get(&n.path).map(|s| s.as_str()).unwrap();
                (n.path.as_str(), rel, n.name.as_str(), score)
            })
            .collect();
        candidates.sort_by(|a, b| {
            b.3.cmp(&a.3)
                .then_with(|| cmp_utf16(a.2, b.2))
                .then_with(|| cmp_utf16(a.1, b.1))
        });
        out.push_str(",\"total\":");
        let _ = write!(out, "{total}");
        out.push_str(",\"candidates\":[");
        for (ci, (_, rel, name, score)) in candidates.iter().enumerate() {
            if ci > 0 {
                out.push(',');
            }
            out.push('[');
            push_json_str(&mut out, rel);
            out.push(',');
            push_json_str(&mut out, name);
            out.push(',');
            let _ = write!(out, "{score}");
            out.push(']');
        }
        let shown: Vec<String> = candidates
            .iter()
            .take(*max_notes)
            .map(|(abs, _, _, _)| (*abs).to_string())
            .collect();
        let store_hits = store.hits(&shown, terms, *max_hits);
        out.push_str("],\"hits\":[");
        let mut first = true;
        for item in store_hits.into_iter().flatten() {
            if !first {
                out.push(',');
            }
            first = false;
            let (note, found) = item;
            let rel = rel_by_abs.get(&note.path).unwrap();
            push_found(&mut out, rel, &note.name, &found);
        }
        out.push_str("]}}");
    }
    out.push(']');
    print!("{out}");
}
