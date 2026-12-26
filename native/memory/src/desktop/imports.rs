//! Opt-in, read-only material. Each request supplies a source key and version, never a file name.
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
};
use userbank_memory::{
    access::{physical, profile},
    model::*,
    store::{atomic, Store},
};
mod planner;

#[derive(Serialize, Deserialize, Default)]
#[serde(default, deny_unknown_fields)]
pub struct Sources {
    dream: String,
    context: String,
    claude: bool,
    codex: bool,
    agy: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    original_dream_root: Option<String>,
}
impl Sources {
    fn settings(bank: &Store) -> Result<Self> {
        let path = bank.root.join("sources.json");
        if !path.try_exists().map_err(io)? {
            return Ok(Self::default());
        }
        serde_json::from_str(&read_file(&path)?).map_err(|_| "本机来源设置无法读取".into())
    }
    pub fn save(&mut self, bank: &Store) -> Result<()> {
        let _guard = bank.lock()?;
        let before = Self::settings(bank)?;
        for (key, slot, old) in [
            ("context", &mut self.context, &before.context),
            ("dream", &mut self.dream, &before.dream),
        ] {
            if slot.is_empty() || slot == old {
                continue;
            }
            let path = Path::new(slot);
            if !path.is_absolute() || path.is_symlink() || !path.is_dir() {
                return Err("请选择本机有效资料目录".into());
            }
            let ok = if key == "context" {
                ["README.md", "目标.md"]
                    .iter()
                    .all(|p| path.join(p).is_file())
            } else {
                path.join("plans").is_dir() || path.join("manifestation.vault.json").is_file()
            };
            if !ok {
                return Err("该目录不符合所选来源的格式".into());
            }
            *slot = physical(path).map_err(io)?.display().to_string();
        }
        self.original_dream_root = before.original_dream_root;
        if before.dream != self.dream && self.original_dream_root.is_none() {
            let original = if before.dream.is_empty() {
                &self.dream
            } else {
                &before.dream
            };
            self.original_dream_root = Some(hash(original))
        }
        atomic(
            &bank.root.join("sources.json"),
            json!(&self).to_string().as_bytes(),
        )
    }
    fn identity(&self) -> String {
        hash(json!(self).to_string())
    }
    fn resolve(&self, home: &Path, key: &str) -> Result<PathBuf> {
        let path = match key {
            "dream" if !self.dream.is_empty() => PathBuf::from(&self.dream),
            "context" if !self.context.is_empty() => PathBuf::from(&self.context),
            "codex" if self.codex => home.join(".codex/memories"),
            "claude" if self.claude => home.join(".claude/projects"),
            "agy" if self.agy => home.join(".gemini"),
            _ => return Err("未启用此来源".into()),
        };
        if path.is_absolute() && path.is_dir() && physical(&path).is_ok_and(|p| p == path) {
            Ok(path)
        } else {
            Err("来源目录失效或已被重定向".into())
        }
    }
}

pub fn local_snapshot(bank: &Store, _: &Path) -> Result<Value> {
    let (mut cards, mut warnings) = bank.all()?;
    cards.retain(|n| n.status != "applied");
    let cfg = Sources::settings(bank).unwrap_or_else(|_| {
        warnings.push("来源配置无效，已暂停外部读取".into());
        Sources::default()
    });
    Ok(
        json!({"cards":cards,"sources":cfg,"source_revision":cfg.identity(),"root":bank.root,"warnings":warnings}),
    )
}
pub fn feed(bank: &Store) -> Result<String> {
    let mut marks = Vec::new();
    let mut folders = vec![
        bank.root.join("memories"),
        bank.root.join("confirmed"),
        bank.root.join("withdrawn"),
    ];
    if let Some(project) = &bank.project {
        folders.push(project.join("entries"));
    } else if let Ok(file) = fs::symlink_metadata(bank.root.join("sources.json")) {
        marks.push(format!("sources:{:?}:{}", file.modified().ok(), file.len()));
    }
    for (i, dir) in folders.iter().enumerate() {
        if !dir.is_dir() || dir.is_symlink() {
            continue;
        }
        for entry in fs::read_dir(dir).map_err(io)? {
            let entry = entry.map_err(io)?;
            if let Ok(meta) = fs::symlink_metadata(entry.path()) {
                marks.push(format!(
                    "{i}:{:?}:{:?}:{}",
                    entry.file_name(),
                    meta.modified().ok(),
                    meta.len()
                ));
            }
        }
    }
    marks.sort();
    Ok(hash(marks.join("|")))
}
fn children(dir: &Path, folders: bool) -> Vec<PathBuf> {
    if dir.is_symlink() {
        return vec![];
    }
    let mut list = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .filter_map(|x| x.ok())
        .filter_map(|e| {
            let ty = e.file_type().ok()?;
            if e.file_name().to_string_lossy().starts_with('.') {
                return None;
            }
            if (folders && ty.is_dir())
                || (!folders && ty.is_file() && e.path().extension()?.eq_ignore_ascii_case("md"))
            {
                Some(e.path())
            } else {
                None
            }
        })
        .collect::<Vec<_>>();
    list.sort();
    list
}

fn candidates(root: &Path, key: &str) -> Vec<PathBuf> {
    match key {
        "context" => [
            children(root, false),
            children(&root.join("products"), false),
        ]
        .concat(),
        "codex" => [
            vec![root.join("MEMORY.md")],
            children(&root.join("extensions/ad_hoc/notes"), false),
        ]
        .concat(),
        "claude" => children(root, true)
            .iter()
            .flat_map(|p| children(&p.join("memory"), false))
            .collect(),
        "agy" => {
            let mut files: Vec<_> = ["antigravity", "antigravity-cli"]
                .into_iter()
                .map(|name| root.join(name).join("brain"))
                .filter(|brain| physical(brain).is_ok_and(|p| p == *brain))
                .flat_map(|brain| children(&brain, true))
                .flat_map(|session| children(&session, false))
                .collect();
            files.sort_by_cached_key(|p| {
                std::cmp::Reverse(p.metadata().and_then(|m| m.modified()).ok())
            });
            files.truncate(150);
            files
        }
        _ => vec![],
    }
}

/// Keep the whole heading and all subheadings in their section. A code sample
/// in the index must not create an extra memory or lose its first line.
fn sections(text: &str) -> Vec<&str> {
    let mut chunks = Vec::new();
    let mut offset = 0;
    let mut start = 0;
    let mut fence = None;
    for line in text.split_inclusive('\n') {
        let trimmed = line.trim_start();
        if let Some(mark) = fence {
            if trimmed.starts_with(mark) {
                fence = None;
            }
        } else if let Some(mark) = ["~~~", "\x60\x60\x60"]
            .into_iter()
            .find(|m| trimmed.starts_with(m))
        {
            fence = Some(mark);
        } else if line.starts_with("# ") && offset > 0 {
            chunks.push(&text[start..offset]);
            start = offset;
        }
        offset += line.len();
    }
    chunks.push(&text[start..]);
    chunks
}

fn read_notes(
    key: &str,
    root: &Path,
    warnings: &mut Vec<String>,
    selection: Option<&[Value]>,
) -> Vec<Card> {
    let mut notes = Vec::new();
    for path in candidates(root, key) {
        // A selection can narrow the existing source to direct children only.
        // Never open a path supplied by the renderer or read non-selected bodies.
        if selection.is_some_and(|names| {
            path.parent() != Some(root)
                || !names
                    .iter()
                    .any(|n| n.as_str() == path.file_name().and_then(|s| s.to_str()))
        }) {
            continue;
        }
        if physical(&path).ok().as_ref() != Some(&path) {
            continue;
        }
        let Ok(raw) = read_file(&path) else {
            warnings.push(format!("{key} · 跳过不可读或超限文档"));
            continue;
        };
        let relative = path
            .strip_prefix(root)
            .unwrap()
            .to_string_lossy()
            .replace('\\', "/");
        let time = path
            .metadata()
            .and_then(|m| m.modified())
            .map(|t| DateTime::<Utc>::from(t).to_rfc3339())
            .unwrap_or_default();
        let split = key == "codex" && relative == "MEMORY.md";
        let sections = if split {
            sections(&raw)
        } else {
            vec![raw.as_str()]
        };
        for (i, text) in sections.into_iter().enumerate() {
            if text.trim().is_empty() {
                continue;
            }
            let title = if split {
                text.lines()
                    .next()
                    .unwrap_or("")
                    .trim_start_matches("# ")
                    .trim_start_matches("Task Group: ")
                    .trim()
            } else {
                path.file_stem().unwrap_or_default().to_str().unwrap_or("")
            };
            let anchor = if split {
                format!("#{i}")
            } else {
                String::new()
            };
            let body = text.trim().to_owned();
            let project = match key {
                "claude" => relative.split('/').next().unwrap_or_default(),
                "agy" => relative.split('/').nth(2).unwrap_or_default(),
                _ => "",
            };
            let note = Card {
                id: format!("{key}:{relative}{anchor}"),
                revision: hash(&body),
                changed: time.clone(),
                path: relative.clone(),
                source: key.into(),
                author: key.into(),
                status: "local".into(),
                content: Content {
                    title: title.chars().take(120).collect(),
                    body,
                    kind: "note".into(),
                    project: project.to_owned(),
                },
                ..Default::default()
            };
            notes.push(note)
        }
    }
    notes
}

pub fn read_source(
    bank: &Store,
    home: &Path,
    key: &str,
    revision: &str,
    files: Option<&Value>,
) -> Result<Value> {
    let cfg = Sources::settings(bank)?;
    if revision != cfg.identity() {
        return Err("来源已变更".into());
    }
    let root = cfg.resolve(home, key)?;
    let selection = match files {
        Some(value) => {
            let names = value.as_array().ok_or("请选择资料文件")?;
            if key != "context"
                || names.len() > 100
                || names.iter().any(|v| {
                    v.as_str().is_none_or(|n| {
                        !n.ends_with(".md") || n.contains(['/', '\\']) || n.starts_with('.')
                    })
                })
            {
                return Err("仅可选取已连接目录的直接 Markdown 文件".into());
            }
            Some(names.as_slice())
        }
        None => None,
    };
    let mut warnings = vec![];
    let mut cards = if key == "dream" {
        planner::load(
            home,
            &root,
            cfg.original_dream_root.as_deref(),
            &mut warnings,
        )?
    } else {
        read_notes(key, &root, &mut warnings, selection)
            .into_iter()
            .map(|n| json!(n))
            .collect()
    };
    for card in &mut cards {
        // References persisted in excerpts reveal neither native paths nor raw IDs.
        let digest = match card["referenceKey"].as_str() {
            Some(reference) => hash(reference),
            None => hash(format!("{key}\0{}\0{}", root.display(), card["id"])),
        };
        card["evidence"] = json!(format!("source:{digest}"));
        if card["referenceKey"].is_null() {
            card["referenceKey"] = card["evidence"].clone();
            if matches!(key, "claude" | "codex" | "agy") {
                card["referenceAliases"] = json!([card["id"]]);
            }
        } else if let Some(aliases) = card["referenceAliases"].as_array_mut() {
            // A v2 provider may explicitly attest migration from a v1 vault.
            // Match the previous private excerpt digest only with that proof.
            let previous: Vec<_> = aliases
                .iter()
                .filter_map(Value::as_str)
                .filter(|s| s.contains("@v1-"))
                .map(|s| json!(format!("source:{}", hash(s))))
                .collect();
            aliases.extend(previous);
        }
    }
    if Sources::settings(bank)?.identity() != revision {
        return Err("本次读取已失效".into());
    }
    Ok(json!({"cards":cards,"warnings":warnings}))
}

pub fn reveal(store: Store, id: String) -> Result<PathBuf> {
    if id.is_empty() {
        return Ok(store.root.join("memories"));
    }
    if let Ok(c) = store.read(&id) {
        return Ok(store.root.join(c.path));
    }
    let key = id.split_once(':').ok_or("原文不可用")?.0;
    let cfg = Sources::settings(&store)?;
    let home = profile()?;
    let root = cfg.resolve(&home, key)?;
    let batch = read_source(&store, &home, key, &cfg.identity(), None)?;
    let rel = batch["cards"]
        .as_array()
        .and_then(|xs| xs.iter().find(|x| x["id"] == id))
        .and_then(|c| c["path"].as_str())
        .filter(|p| !p.is_empty())
        .ok_or("请到来源应用查看原件")?;
    let path = physical(&root.join(rel)).map_err(io)?;
    if !path.starts_with(root) || !path.is_file() {
        return Err("原文路径已变化".into());
    }
    Ok(path)
}
