//! desktop/note-search.mjs: ranking every note for a query, and the lines
//! and snippets of the notes shown. Terms come lower-cased from parseQuery.

use crate::fast;
use crate::js::{self, Offsets};
use crate::parse::{atx, fence_open};
use crate::snippet::{protected_spans, safe_window};
use fancy_regex::Regex;
use memchr::memmem;
use std::sync::LazyLock;

const BEFORE: i64 = 24;
const WIDTH: i64 = 96;

static TABLE_ROW: LazyLock<Regex> = LazyLock::new(|| js::re(r"^\s*\|.*\|\s*$"));
static HEAD_MARK: LazyLock<Regex> = LazyLock::new(|| js::re(r"^\s{0,3}(?:#{1,6}\s+|>\s?)+"));
static LIST_MARK: LazyLock<Regex> =
    LazyLock::new(|| js::re(r"^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?"));
static IMAGE: LazyLock<Regex> = LazyLock::new(|| js::re(r"!\[([^\]\n]*)\]\([^)\n]*\)"));
static LINK: LazyLock<Regex> =
    LazyLock::new(|| js::re(r#"\[([^\]\n]*)\]\((<[^>\n]*>|[^)\s]*)(?:\s+"[^"\n]*")?\)"#));
static TAG: LazyLock<Regex> = LazyLock::new(|| js::re_i(r"<\/?[a-z][^>\n]*>"));
static TICKS: LazyLock<Regex> = LazyLock::new(|| js::re(r"`+"));
static SPACES: LazyLock<Regex> = LazyLock::new(|| js::re(r"\s+"));
static ANGLE: LazyLock<Regex> = LazyLock::new(|| js::re(r"^<|>$"));

static FRONT_START: LazyLock<Regex> = LazyLock::new(|| js::re(r"^---[ \t]*$"));
static FRONT_END: LazyLock<Regex> = LazyLock::new(|| js::re(r"^(?:---|\.\.\.)[ \t]*$"));
static SETEXT_EQ: LazyLock<Regex> = LazyLock::new(|| js::re(r"^ {0,3}=+[ \t]*$"));
static NOT_SETEXT: LazyLock<Regex> =
    LazyLock::new(|| js::re(r"^(?: {4,}|\t| {0,3}(?:[-*+>|#]|\d+[.)]|`{3}|~{3}))"));
static TITLE_CODE: LazyLock<Regex> =
    LazyLock::new(|| js::re(r"(`+)([^`]|[^`][\s\S]*?[^`])\1"));
static TITLE_PAREN_MATH: LazyLock<Regex> = LazyLock::new(|| js::re(r"\\\(([\s\S]*?)\\\)"));
static TITLE_DOLLAR_MATH: LazyLock<Regex> = LazyLock::new(|| js::re(r"\$\$([\s\S]*?)\$\$"));
static TITLE_INLINE_MATH: LazyLock<Regex> =
    LazyLock::new(|| js::re(r"(?<![\\$])\$(?!\s)([^$\n]*?[^\s\\])\$(?!\d)"));
static TITLE_IMG: LazyLock<Regex> = LazyLock::new(|| js::re(r"!\[[^\]]*\]\([^)]*\)"));
static TITLE_LINK: LazyLock<Regex> = LazyLock::new(|| js::re(r"\[([^\]]*)\]\([^)]*\)"));
static TITLE_REF_LINK: LazyLock<Regex> = LazyLock::new(|| js::re(r"\[([^\]]*)\]\[[^\]]*\]"));
static TITLE_TAG: LazyLock<Regex> =
    LazyLock::new(|| js::re_i(r"<\/?[a-z][a-z0-9-]*(?:\s[^<>]*)?\/?>|<!--[\s\S]*?-->"));
static TITLE_STRONG: LazyLock<Regex> = LazyLock::new(|| js::re(r"\*\*|__|~~|=="));
static TITLE_EM_OPEN: LazyLock<Regex> =
    LazyLock::new(|| js::re(r"(^|[^\p{L}\p{N}\\])[*_](?=\S)"));
static TITLE_EM_CLOSE: LazyLock<Regex> =
    LazyLock::new(|| js::re(r"(?<=\S)(?<!\\)[*_](?=$|[^\p{L}\p{N}])"));
static TITLE_ESC: LazyLock<Regex> = LazyLock::new(|| js::re(r"\\([!-/:-@[-`{-~])"));
static TITLE_KEEP: LazyLock<Regex> = LazyLock::new(|| js::re("\0(\\d+)\0"));

/// desktop/folder-index.mjs `isIndexName`.
pub fn is_index_name(name: &str) -> bool {
    let lower = name.to_lowercase();
    lower == "_目录.md" || lower == "summary.md"
}

pub struct LeadingHeading {
    pub title: String,
    pub line: usize,
}

fn front_lines(lines: &[&str]) -> usize {
    if lines.len() < 3 || !FRONT_START.is_match(lines[0]).unwrap() {
        return 0;
    }
    for (i, line) in lines.iter().enumerate().skip(2) {
        if FRONT_END.is_match(line).unwrap() {
            return i + 1;
        }
    }
    0
}

/// desktop/note-names.mjs `plainTitle`.
pub fn plain_title(raw: &str) -> String {
    let mut kept: Vec<String> = Vec::new();
    let keep = |kept: &mut Vec<String>, text: &str| {
        kept.push(text.to_string());
        format!("\0{}\0", kept.len() - 1)
    };
    let s = raw.replace('\0', "");
    let s = TITLE_CODE
        .replace_all(&s, |c: &fancy_regex::Captures| keep(&mut kept, js::trim(&c[2])))
        .into_owned();
    let s = TITLE_PAREN_MATH
        .replace_all(&s, |c: &fancy_regex::Captures| keep(&mut kept, js::trim(&c[1])))
        .into_owned();
    let s = TITLE_DOLLAR_MATH
        .replace_all(&s, |c: &fancy_regex::Captures| keep(&mut kept, js::trim(&c[1])))
        .into_owned();
    let s = TITLE_INLINE_MATH
        .replace_all(&s, |c: &fancy_regex::Captures| keep(&mut kept, &c[1]))
        .into_owned();
    let s = js::replace_all(&TITLE_IMG, &s, "");
    let s = TITLE_LINK
        .replace_all(&s, |c: &fancy_regex::Captures| c[1].to_string())
        .into_owned();
    let s = TITLE_REF_LINK
        .replace_all(&s, |c: &fancy_regex::Captures| c[1].to_string())
        .into_owned();
    let s = js::replace_all(&TITLE_TAG, &s, "");
    let s = js::replace_all(&TITLE_STRONG, &s, "");
    let s = TITLE_EM_OPEN
        .replace_all(&s, |c: &fancy_regex::Captures| c[1].to_string())
        .into_owned();
    let s = js::replace_all(&TITLE_EM_CLOSE, &s, "");
    let s = TITLE_ESC
        .replace_all(&s, |c: &fancy_regex::Captures| c[1].to_string())
        .into_owned();
    let s = TITLE_KEEP
        .replace_all(&s, |c: &fancy_regex::Captures| {
            kept[c[1].parse::<usize>().unwrap()].clone()
        })
        .into_owned();
    let s = js::replace_all(&SPACES, &s, " ");
    js::trim(&s).to_string()
}

/// desktop/note-names.mjs `leadingHeading`.
pub fn leading_heading(text: &str) -> Option<LeadingHeading> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let lines = js::split_lines(text);
    let mut i = front_lines(&lines);
    while i < lines.len() && js::trim(lines[i]).is_empty() {
        i += 1;
    }
    if i >= lines.len() {
        return None;
    }
    let line = lines[i];
    if let Some(c) = atx(line) {
        if c.get(1).unwrap().as_str().len() == 1 {
            let raw = js::trim(c.get(2).map_or("", |m| m.as_str()));
            let title = plain_title(raw);
            return if title.is_empty() {
                None
            } else {
                Some(LeadingHeading { title, line: i })
            };
        }
        return None;
    }
    if i + 1 < lines.len()
        && SETEXT_EQ.is_match(lines[i + 1]).unwrap()
        && !NOT_SETEXT.is_match(line).unwrap()
    {
        let raw = js::trim(line);
        let title = plain_title(raw);
        return if title.is_empty() {
            None
        } else {
            Some(LeadingHeading { title, line: i })
        };
    }
    None
}

/// What a line reads as once rendered (note-search.mjs `readable`).
pub fn readable(line: &str, targets: bool) -> String {
    let mut line = line.to_string();
    if TABLE_ROW.is_match(&line).unwrap() {
        let t = js::trim(&line);
        let inner = &t[1..t.len() - 1];
        // split(/(?<!\\)\|/)
        let mut cells = Vec::new();
        let mut from = 0;
        let b = inner.as_bytes();
        for (i, &c) in b.iter().enumerate() {
            if c == b'|' && (i == 0 || b[i - 1] != b'\\') {
                cells.push(&inner[from..i]);
                from = i + 1;
            }
        }
        cells.push(&inner[from..]);
        line = cells
            .into_iter()
            .map(js::trim)
            .filter(|c| !c.is_empty())
            .collect::<Vec<_>>()
            .join(" · ");
    }
    let text = js::replace_all(&HEAD_MARK, &line, "");
    let text = js::replace_all(&LIST_MARK, &text, "");
    let text = IMAGE.replace_all(&text, "$1").into_owned();
    let text = LINK
        .replace_all(&text, |c: &fancy_regex::Captures| {
            if targets {
                let href = js::replace_all(&ANGLE, &c[2], "");
                let shown = js::decode_uri(&href, ";/?:@&=+$,#").unwrap_or(href);
                format!("{} ({shown})", &c[1])
            } else {
                c[1].to_string()
            }
        })
        .into_owned();
    let text = js::replace_all(&TAG, &text, "");
    // Emphasis markers go outside formulas only.
    let mut out = String::with_capacity(text.len());
    let mut last = 0;
    let plain = |part: &str| {
        let p = fast::remove(part, &fast::strong_marks(part));
        let p = fast::remove(&p, &fast::em_marks(&p));
        js::replace_all(&TICKS, &p, "")
    };
    for (a, b) in fast::math(&text) {
        out.push_str(&plain(&text[last..a]));
        out.push_str(&text[a..b]);
        last = b;
    }
    out.push_str(&plain(&text[last..]));
    let out = js::replace_all(&SPACES, &out, " ");
    js::trim(&out).to_string()
}

/// Every [start, end) (UTF-16) where a term occurs in lower-cased text, in
/// order and without overlaps.
fn occurrences(lower: &str, terms: &[String]) -> Vec<(i64, i64)> {
    let offsets = Offsets::new(lower);
    let mut found = Vec::new();
    for term in terms {
        let mut at = 0;
        while let Some(p) = memmem::find(&lower.as_bytes()[at..], term.as_bytes()) {
            let s = at + p;
            found.push((offsets.at(s), offsets.at(s + term.len())));
            at = s + term.len();
        }
    }
    found.sort_by(|a, b| a.0.cmp(&b.0).then(b.1.cmp(&a.1)));
    let mut merged: Vec<(i64, i64)> = Vec::new();
    for r in found {
        if merged.last().is_none_or(|m| r.0 >= m.1) {
            merged.push(r);
        }
    }
    merged
}

pub type Part = (Vec<u16>, bool);

fn snippet(text: &str, ranges: &[(i64, i64)]) -> Vec<Part> {
    let u = js::utf16(text);
    let len = u.len() as i64;
    let mut start = 0;
    let mut end = len;
    if len > WIDTH {
        if let Some(&first) = ranges.first() {
            start = (first.0 - BEFORE).max(0);
            end = len.min(start + WIDTH);
            start = start.min(end - WIDTH).max(0);
            (start, end) = safe_window(len, start, end, first, 240, &protected_spans(text));
        }
    }
    let mut parts: Vec<Part> = Vec::new();
    let mut at = start;
    for &(from, to) in ranges {
        if to <= start || from >= end {
            continue;
        }
        let a = from.max(start);
        let b = to.min(end);
        if a > at {
            parts.push((js::slice16(&u, at, a).to_vec(), false));
        }
        parts.push((js::slice16(&u, a, b).to_vec(), true));
        at = b;
    }
    if at < end {
        parts.push((js::slice16(&u, at, end).to_vec(), false));
    }
    if start > 0 {
        parts.insert(0, (js::utf16("…"), false));
    }
    if end < len {
        parts.push((js::utf16("…"), false));
    }
    parts
}

/// The name without ".md" or ".markdown", lower-cased.
pub fn bare_name(name: &str) -> String {
    let l = name.to_ascii_lowercase();
    let cut = if l.ends_with(".md") {
        name.len() - 3
    } else if l.ends_with(".markdown") {
        name.len() - 9
    } else {
        name.len()
    };
    name[..cut].to_lowercase()
}

/// note-search.mjs `rank`: None when a term is missing.
pub fn rank(bare: &str, lower: &str, terms: &[String]) -> Option<u32> {
    if terms.is_empty()
        || !terms
            .iter()
            .all(|t| bare.contains(t.as_str()) || memmem::find(lower.as_bytes(), t.as_bytes()).is_some())
    {
        return None;
    }
    let bytes = lower.as_bytes();
    let mut count = 0u32;
    let mut headings: Vec<usize> = Vec::new();
    for term in terms {
        let finder = memmem::Finder::new(term.as_bytes());
        let mut at = 0;
        while count < 200 {
            let Some(p) = finder.find(&bytes[at..]) else { break };
            let s = at + p;
            count += 1;
            let line = memchr::memrchr(b'\n', &bytes[..=s]).map_or(0, |x| x + 1);
            if bytes.get(line) == Some(&b'#') && !headings.contains(&line) {
                headings.push(line);
            }
            at = s + term.len();
        }
    }
    let name_hit = terms.iter().all(|t| bare.contains(t.as_str()));
    Some(if name_hit { 1000 } else { 0 } + headings.len() as u32 * 20 + count.min(100))
}

pub struct Hit {
    pub line: u32,
    pub column: u32,
    pub section: String,
    pub heading: bool,
    pub snippet: Vec<Part>,
}

pub struct Found {
    pub title: Option<String>,
    pub name_hit: bool,
    pub count: u32,
    pub hits: Vec<Hit>,
}

struct Heading {
    level: usize,
    text: String,
    is_title: bool,
}

fn push_heading(stack: &mut Vec<Heading>, heading: Option<Heading>) {
    let Some(heading) = heading else { return };
    while stack.last().is_some_and(|top| top.level >= heading.level) {
        stack.pop();
    }
    if !heading.text.is_empty() {
        stack.push(heading);
    }
}

fn stack_section(stack: &[Heading]) -> String {
    let slice = if stack.len() > 1 && stack[0].is_title {
        &stack[1..]
    } else {
        stack
    };
    slice
        .iter()
        .map(|item| item.text.as_str())
        .filter(|text| !text.is_empty())
        .collect::<Vec<_>>()
        .join(" › ")
}

/// note-search.mjs `searchNote`: None when a term is missing.
pub fn search_note(name: &str, text: &str, lower_text: &str, terms: &[String], max_hits: usize) -> Option<Found> {
    let bare = bare_name(name);
    if terms.is_empty()
        || !terms
            .iter()
            .all(|t| bare.contains(t.as_str()) || memmem::find(lower_text.as_bytes(), t.as_bytes()).is_some())
    {
        return None;
    }
    let leading = leading_heading(text);
    let title_line = leading.as_ref().map(|h| h.line);
    let title = if is_index_name(name) {
        None
    } else {
        leading.map(|h| h.title)
    };
    search_note_loaded(&bare, text, title, title_line, terms, max_hits)
}

pub(crate) fn search_note_with_title(
    name: &str,
    text: &str,
    lower_text: &str,
    title: Option<String>,
    title_line: Option<usize>,
    terms: &[String],
    max_hits: usize,
) -> Option<Found> {
    let bare = bare_name(name);
    if terms.is_empty()
        || !terms
            .iter()
            .all(|t| bare.contains(t.as_str()) || memmem::find(lower_text.as_bytes(), t.as_bytes()).is_some())
    {
        return None;
    }
    search_note_loaded(&bare, text, title, title_line, terms, max_hits)
}

fn search_note_loaded(
    bare: &str,
    text: &str,
    title: Option<String>,
    title_line: Option<usize>,
    terms: &[String],
    max_hits: usize,
) -> Option<Found> {
    let mut hits: Vec<(Hit, usize)> = Vec::new();
    let mut fence: Option<String> = None;
    let mut stack: Vec<Heading> = Vec::new();
    let mut count = 0u32;
    for (i, line) in js::split_lines(text).into_iter().enumerate() {
        let open = fence_open(line);
        let open = open.as_ref().map(|c| c.get(1).unwrap().as_str());
        let mut heading: Option<Heading> = None;
        if let Some(f) = &fence {
            if let Some(o) = open {
                if o.as_bytes()[0] == f.as_bytes()[0] && o.len() >= f.len() {
                    fence = None;
                }
            }
        } else if let Some(o) = open {
            fence = Some(o.to_string());
        } else if let Some(c) = atx(line) {
            let level = c.get(1).unwrap().as_str().len();
            heading = Some(Heading {
                level,
                text: readable(c.get(2).map_or("", |m| m.as_str()), false),
                is_title: level == 1 && title_line == Some(i),
            });
        }
        let lower = line.to_lowercase();
        if !terms.iter().any(|t| lower.contains(t.as_str())) {
            push_heading(&mut stack, heading);
            continue;
        }
        let raw = occurrences(&lower, terms);
        count += raw.len() as u32;
        let shown = readable(line, false);
        let mut display = shown;
        let mut ranges = occurrences(&display.to_lowercase(), terms);
        if ranges.is_empty() {
            display = readable(line, true);
            ranges = occurrences(&display.to_lowercase(), terms);
        }
        if ranges.is_empty() {
            display = js::trim(line).to_string();
            ranges = occurrences(&display.to_lowercase(), terms);
        }
        let distinct = terms.iter().filter(|t| lower.contains(t.as_str())).count();
        hits.push((
            Hit {
                line: i as u32 + 1,
                column: raw[0].0 as u32 + 1,
                section: if heading.is_some() { String::new() } else { stack_section(&stack) },
                heading: heading.is_some(),
                snippet: snippet(&display, &ranges),
            },
            distinct,
        ));
        push_heading(&mut stack, heading);
    }
    let name_hit = terms.iter().all(|t| bare.contains(t.as_str()));
    hits.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.line.cmp(&b.0.line)));
    hits.truncate(max_hits);
    hits.sort_by(|a, b| a.0.line.cmp(&b.0.line));
    Some(Found {
        title,
        name_hit,
        count,
        hits: hits.into_iter().map(|(h, _)| h).collect(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn readable_lines() {
        assert_eq!(readable("## A **bold** [link](x.md) `code`", false), "A bold link code");
        assert_eq!(readable("| a | b |", false), "a · b");
        assert_eq!(readable("$a_i^*$ and *em*", false), "$a_i^*$ and em");
        assert_eq!(readable("[x](a%20b.md)", true), "x (a b.md)");
    }

    #[test]
    fn ranking() {
        let terms = vec!["proof".to_string()];
        let text = "# proof\n\nproof and proof";
        assert_eq!(rank("note", &text.to_lowercase(), &terms), Some(20 + 3));
        assert_eq!(rank("proof", &text.to_lowercase(), &terms), Some(1000 + 20 + 3));
        assert_eq!(rank("x", "y", &terms), None);
    }

    #[test]
    fn title_and_plain_title() {
        assert_eq!(plain_title("关于 $x^2$ 的**性质**"), "关于 x^2 的性质");
        assert_eq!(plain_title("[链接](a.md) 与 `code` 与 <b>粗</b>"), "链接 与 code 与 粗");
        assert_eq!(plain_title("a\\*b\\_c *斜体* snake_case"), "a*b_c 斜体 snake_case");
        assert_eq!(plain_title("价格 $5 和 $6"), "价格 $5 和 $6");
        assert_eq!(plain_title("![图](a.png)标题"), "标题");
        assert_eq!(plain_title("用 `<div>` 和 `a*b*c`"), "用 <div> 和 a*b*c");
        assert_eq!(plain_title("$a_1 * b_2$ 的**和**"), "a_1 * b_2 的和");
        assert_eq!(plain_title("`__init__` 方法"), "__init__ 方法");
        assert_eq!(plain_title(r"\\ \* \` \_ \[ \] \~"), r"\ * ` _ [ ] ~");

        let h1 = leading_heading("\u{feff}---\ntitle: x\n---\n\n#   第一章：极限  #\n").unwrap();
        assert_eq!((h1.title, h1.line), ("第一章：极限".into(), 4));
        let setext = leading_heading("Setext\n===\n").unwrap();
        assert_eq!((setext.title, setext.line), ("Setext".into(), 0));
        assert!(leading_heading("正文\n\n# 后来的标题").is_none());
        assert!(leading_heading("## 二级").is_none());
        assert!(leading_heading("#\n").is_none());
        assert!(leading_heading("    code\n===\n").is_none());
        assert!(leading_heading("---\n---\n# 标题\n").is_none());

        assert!(is_index_name("_目录.md"));
        assert!(is_index_name("summary.md"));
        assert!(is_index_name("SUMMARY.MD"));
        assert!(!is_index_name("notes.md"));
    }

    #[test]
    fn nested_sections_and_index_title() {
        let text = [
            "# Title",
            "",
            "top match",
            "",
            "## Part 1",
            "",
            "first match",
            "",
            "## Part 2",
            "",
            "### Part 2.1",
            "",
            "deep match",
            "",
            "### Part 2.2",
            "",
            "sibling match",
            "",
            "## ",
            "",
            "after empty match",
            "",
            "## Part 3",
            "",
            "reset match",
            "",
            "# Second",
            "",
            "## Under Second",
            "",
            "second match",
        ]
        .join("\n");
        let terms = vec!["match".to_string()];
        let found = search_note("nest.md", &text, &text.to_lowercase(), &terms, 50).unwrap();
        assert_eq!(found.title.as_deref(), Some("Title"));
        let sections: Vec<&str> = found.hits.iter().map(|h| h.section.as_str()).collect();
        assert_eq!(
            sections,
            vec![
                "Title",
                "Part 1",
                "Part 2 › Part 2.1",
                "Part 2 › Part 2.2",
                "Title",
                "Part 3",
                "Second › Under Second",
            ]
        );

        let idx_text = "# Index Title\n\n## Section\n\nbody match\n";
        let idx_found = search_note("_目录.md", idx_text, &idx_text.to_lowercase(), &terms, 50).unwrap();
        assert_eq!(idx_found.title, None);
        assert_eq!(idx_found.hits[0].section, "Section");
    }
}
