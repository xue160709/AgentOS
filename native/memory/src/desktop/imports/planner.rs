//! Import only direct v1 notes or an explicitly authorized, committed v2 projection.
//! A short-lived reader always requests a full projection: no stale cache on revocation.
use super::*;
use std::collections::{BTreeMap, BTreeSet};
const SCOPE: &str = "userbank.local.v1";

#[cfg(unix)]
fn projection(home: &Path, root: &Path) -> Result<Value> {
    use std::{
        io::{BufRead, BufReader, Read, Write},
        os::unix::{
            fs::{FileTypeExt, MetadataExt},
            net::UnixStream,
        },
        time::Duration,
    };
    let socket = home.join("Library/Application Support/Dream/userbank-v1.sock");
    let meta = socket.symlink_metadata().map_err(io)?;
    if !meta.file_type().is_socket()
        || meta.mode() & 0o077 != 0
        || meta.uid() != home.metadata().map_err(io)?.uid()
    {
        return Err("未找到已授权的 Dream 本机接口".into());
    }
    let mut conn = UnixStream::connect(socket).map_err(io)?;
    let deadline = Some(Duration::from_secs(2));
    conn.set_read_timeout(deadline).map_err(io)?;
    conn.set_write_timeout(deadline).map_err(io)?;
    let key = hash(root.to_str().ok_or("目录编码不受支持")?);
    let req = json!({"op":"read","scope":SCOPE,"schema_version":2,"root_hash":key});
    writeln!(conn, "{req}").map_err(io)?;
    let mut line = String::new();
    BufReader::new(conn.take(16 * MAX_FILE + 1))
        .read_line(&mut line)
        .map_err(io)?;
    if line.len() as u64 > 16 * MAX_FILE || !line.ends_with('\n') {
        return Err("Dream 投影不完整或过大".into());
    }
    let doc: Value = serde_json::from_str(&line).map_err(|_| "投影协议无效")?;
    if doc["root_hash"] != key
        || doc["scope"] != SCOPE
        || doc["schema_version"] != 2
        || doc["mode"] != "full"
        || doc["committed"] != true
        || !doc["generation"].is_u64()
        || doc["generation"] != doc["committed_generation"]
        || doc["vault_id"].as_str().is_none_or(str::is_empty)
        || !doc["records"].is_array()
    {
        return Err("Dream 投影未提交或范围不一致".into());
    }
    Ok(doc)
}
#[cfg(not(unix))]
fn projection(_: &Path, _: &Path) -> Result<Value> {
    Err("此平台尚无 Dream 只读接口".into())
}

fn visible(m: &Value, kind: &str) -> bool {
    if ["archived_at", "deleted_at"]
        .iter()
        .any(|k| !m[k].is_null())
        || ["deleted", "archived"].iter().any(|k| m[k] == true)
        || matches!(m["ai_share"].as_str(), Some("never" | "false"))
        || m["ai_share"] == false
    {
        return false;
    }
    let Some(status) = m["status"].as_str() else {
        return false;
    };
    let sub = m["subtype"]
        .as_str()
        .or_else(|| m["kind"].as_str().filter(|k| *k != kind && *k != "plan"));
    match kind {
        "task" => {
            [
                "inbox",
                "next",
                "scheduled",
                "doing",
                "blocked",
                "done",
                "cancelled",
            ]
            .contains(&status)
                && matches!(sub, None | Some("action" | "recurrence_instance"))
        }
        "habit" => ["active", "paused"].contains(&status) && matches!(sub, None | Some("habit")),
        "goal" => {
            ["active", "paused", "completed"].contains(&status)
                && matches!(sub, None | Some("plan" | "goal"))
        }
        _ => false,
    }
}
fn card(m: &Value, kind: &str, body: &str, path: String, revision: String) -> Option<Card> {
    let id = m["id"].as_str()?;
    let title = m["title"].as_str()?.trim();
    if id.is_empty()
        || id.len() > 160
        || !id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        || !visible(m, kind)
        || title.is_empty()
        || title.len() > 4096
        || body.len() as u64 > MAX_FILE
    {
        return None;
    }
    let mut links = vec![];
    for k in [
        "primary_goal_id",
        "owner_plan_id",
        "parent_plan_id",
        "related_plan_ids",
        "goal_ids",
        "links",
        "parent_task_id",
        "parent_goal_id",
    ] {
        if let Some(v) = m[k].as_str() {
            links.push(format!("dream:{v}"))
        }
        if let Some(arr) = m[k].as_array() {
            links.extend(
                arr.iter()
                    .filter_map(Value::as_str)
                    .map(|v| format!("dream:{v}")),
            )
        }
    }
    let mut details = vec![];
    for key in [
        "priority",
        "planned_for",
        "weekly_budget_minutes",
        "due_date",
        "frequency",
    ] {
        let value = if m["fields"][key].is_null() {
            &m[key]
        } else {
            &m["fields"][key]
        };
        if value.is_number() || value.is_string() {
            details.push((key.into(), value.to_string().trim_matches('"').to_owned()))
        }
    }
    Some(Card {
        id: format!("dream:{id}"),
        author: "dream".into(),
        source: "dream".into(),
        revision,
        path,
        status: m["status"].as_str()?.into(),
        content: Content {
            kind: kind.into(),
            body: body.into(),
            title: title.into(),
            project: String::new(),
        },
        changed: m["updated_at"].as_str().unwrap_or("").into(),
        links,
        details,
        pinned: m["followed"] == true,
        ..Default::default()
    })
}
fn deny_imports(root: &Path) -> Result<BTreeSet<String>> {
    let file = root.join(".planner/apple_reminders.json");
    if file.is_symlink() {
        return Err("绑定异常".into());
    }
    let mut denied = BTreeSet::new();
    if file.try_exists().map_err(io)? {
        let meta: Value = serde_json::from_str(&read_file(&file)?).map_err(|_| "绑定格式异常")?;
        for (key, v) in meta["links"].as_object().ok_or("无法核对 Apple 任务来源")? {
            if v["marker"].as_str().is_none_or(str::is_empty)
                || v["origin"] == "apple"
                || v["state"] == "importing"
            {
                denied.insert(key.clone());
                if let Some(id) = v["task_id"].as_str() {
                    denied.insert(id.into());
                }
            }
        }
    }
    Ok(denied)
}
pub(super) fn load(
    home: &Path,
    root: &Path,
    original: Option<&str>,
    warnings: &mut Vec<String>,
) -> Result<Vec<Value>> {
    let mut records = Vec::new();
    let mut migrated = BTreeMap::new();
    let key;
    let v2 = root.join("plans").exists();
    if v2 {
        let response = projection(home, root)?;
        key = hash(response["vault_id"].as_str().unwrap_or_default());
        let mut deleted = BTreeSet::new();
        if let Some(ids) = response.get("deleted_ids") {
            for id in ids.as_array().ok_or("Dream 撤回记录无效")? {
                deleted.insert(id.as_str().ok_or("Dream 撤回编号无效")?);
            }
        }
        for row in response["records"].as_array().ok_or("缺少投影记录")? {
            let revision = row["version_hash"].as_str().unwrap_or_default();
            if row["allowed"] != true
                || row["id"].as_str().is_none_or(|id| deleted.contains(id))
                || !matches!(row["origin"].as_str(), Some("dream" | "migrated_local"))
                || revision.len() != 64
                || !revision.bytes().all(|b| b.is_ascii_hexdigit())
                || DateTime::parse_from_rfc3339(row["updated_at"].as_str().unwrap_or_default())
                    .is_err()
            {
                continue;
            }
            let kind = match row["kind"].as_str() {
                Some("plan") => "goal",
                Some(s) => s,
                None => continue,
            };
            if let Some(note) = card(
                row,
                kind,
                row["body"].as_str().unwrap_or(""),
                String::new(),
                revision.into(),
            ) {
                if let Some(old) = row["v1_root_hash"].as_str().filter(|h| {
                    row["origin"] == "migrated_local"
                        && h.len() == 64
                        && h.bytes().all(|b| b.is_ascii_hexdigit())
                }) {
                    migrated.insert(note.id.clone(), old.to_string());
                }
                records.push(note)
            }
        }
    } else {
        let raw = read_file(&root.join("manifestation.vault.json"))?;
        let info: Value = serde_json::from_str(&raw).map_err(|_| "Dream 配置无效")?;
        if info["schemaVersion"]
            .as_u64()
            .or(info["schema_version"].as_u64())
            != Some(1)
        {
            return Err("需要授权的 Dream 投影".into());
        }
        key = hash(root.to_string_lossy().as_bytes());
        let tx = root.join(".planner/transactions");
        if root.join(".planner").is_symlink()
            || tx.is_symlink()
            || (tx.exists() && fs::read_dir(tx).map_err(io)?.next().is_some())
        {
            return Err("Dream 正在更新，请稍后重试".into());
        }
        let denied = deny_imports(root);
        if denied.is_err() {
            warnings.push("已暂停读取无法核对来源的任务".into())
        }
        for kind in ["habit", "task", "goal"] {
            for path in children(&root.join(format!("{kind}s")), false) {
                let Ok(doc) = read_file(&path) else {
                    warnings.push("Dream · 跳过不可读文件".into());
                    continue;
                };
                let Ok((m, body)) = frontmatter(&doc) else {
                    continue;
                };
                let id = path.file_stem().unwrap_or_default().to_string_lossy();
                if m["id"] != id.as_ref()
                    || m["type"] != kind
                    || m["origin"]
                        .as_str()
                        .is_some_and(|s| s != "dream" && s != "local")
                    || (kind == "task"
                        && denied
                            .as_ref()
                            .map_or(true, |set| set.contains(id.as_ref())))
                {
                    continue;
                }
                let rel = path
                    .strip_prefix(root)
                    .map_err(|_| "目录错误")?
                    .to_string_lossy()
                    .into_owned();
                if let Some(note) = card(&m, kind, body, rel, hash(&doc)) {
                    records.push(note)
                }
            }
        }
    }
    let mut ids = BTreeSet::new();
    let mut duplicates = BTreeSet::new();
    for c in &records {
        if !ids.insert(c.id.clone()) {
            duplicates.insert(c.id.clone());
        }
    }
    Ok(records
        .into_iter()
        .filter(|c| !duplicates.contains(&c.id))
        .map(|mut c| {
            c.links
                .retain(|id| id != &c.id && ids.contains(id) && !duplicates.contains(id));
            c.links.sort();
            c.links.dedup();
            let mut data = json!(c);
            let mut aliases = Vec::new();
            let version = if v2 { "v2" } else { "v1" };
            data["referenceKey"] = json!(format!("{}@{version}-{key}", c.id));
            let legacy_root = if v2 {
                migrated.get(&c.id).map(|old| {
                    aliases.push(format!("{}@v1-{old}", c.id));
                    old.as_str()
                })
            } else {
                Some(key.as_str())
            };
            if legacy_root.is_some_and(|hash| original.map_or(!v2, |first| first == hash)) {
                aliases.push(c.id);
            }
            data["referenceAliases"] = json!(aliases);
            data
        })
        .collect())
}
