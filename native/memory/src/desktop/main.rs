//! Private, single-request desktop endpoint. The agent CLI never links these operations.
mod daily;
mod imports;
mod legacy;
mod search;
use imports::{feed, local_snapshot, read_source, reveal, Sources};
use model::{Card, Change, Result};
use serde_json::{json, Value};
use std::{io::Read, path::Path};
use store::Store;
use userbank_memory::{
    access::{physical, profile, Access, Project},
    durable, model, store, work,
};

fn text<'a>(v: &'a Value, k: &str) -> Result<&'a str> {
    v[k].as_str().ok_or_else(|| "缺少参数".into())
}

fn update_grant(bank: &Store, v: &Value) -> Result<Value> {
    let _guard = bank.lock()?;
    let mut access = Access::load(bank)?;
    let enabled = v["enabled"].as_bool().ok_or("授权参数无效")?;
    let id = text(v, "id")?;
    if id.is_empty() {
        if access.personal && !enabled {
            work::clear(bank, None)?;
        }
        access.personal = enabled;
    } else {
        let previous = access.projects.iter().find(|p| p.id == id).cloned();
        access.projects.retain(|p| p.id != id);
        if enabled {
            let root = physical(Path::new(text(v, "root")?)).map_err(model::io)?;
            if root.parent().is_none() || Some(&root) == Some(&profile()?) {
                return Err("请选择具体项目目录".into());
            }
            let mut additional = vec![];
            if let Some(dirs) = v["additional"].as_array() {
                for d in dirs {
                    let path =
                        physical(Path::new(d.as_str().ok_or("目录无效")?)).map_err(model::io)?;
                    if !path.is_dir() || path.parent().is_none() || Some(&path) == Some(&profile()?)
                    {
                        return Err("附加目录无效".into());
                    }
                    if path != root && !additional.contains(&path) {
                        additional.push(path)
                    }
                }
            }
            let project = Project {
                id: id.to_owned(),
                name: text(v, "name")?.to_owned(),
                root,
                additional,
                generation: uuid::Uuid::new_v4().to_string(),
            };
            if !project.valid()
                || access
                    .projects
                    .iter()
                    .any(|p| p.roots().any(|a| project.roots().any(|b| b == a)))
            {
                return Err("项目无效或相同目录已授权".into());
            }
            if previous
                .as_ref()
                .is_some_and(|p| p.root == project.root && p.additional == project.additional)
            {
                let mut renamed = previous.unwrap();
                renamed.name = project.name;
                access.projects.push(renamed);
            } else {
                if let Some(p) = previous {
                    work::clear(bank, Some(&p))?
                }
                access.projects.push(project);
            }
        } else if let Some(p) = previous {
            work::clear(bank, Some(&p))?
        }
    }
    store::atomic(
        &bank.root.join("agentos.json"),
        &serde_json::to_vec(&access).map_err(|_| "配置无效")?,
    )?;
    Ok(json!(true))
}

fn fingerprint(bank: &Store, access: &Access) -> Result<String> {
    let mut marks = vec![feed(bank)?, model::hash(read_agentos(bank)?.as_bytes())];
    for project in &access.projects {
        if !project.valid() {
            continue;
        }
        let file = bank
            .root
            .join("work")
            .join(format!("{}.json", project.key()));
        if let Ok(m) = file.symlink_metadata() {
            // An open page must also notice an expired checkpoint when no
            // other client has written anything since the last refresh.
            marks.push(format!(
                "{:?}:{}",
                m.modified(),
                chrono::Utc::now().timestamp() / 60
            ))
        }
        if let Ok(store) = project.store(bank) {
            marks.push(feed(&store)?)
        }
    }
    Ok(model::hash(marks.join("\n").as_bytes()))
}
fn read_agentos(bank: &Store) -> Result<String> {
    let file = bank.root.join("agentos.json");
    if file.exists() {
        model::read_file(&file)
    } else {
        Ok(String::new())
    }
}

fn snapshot_all(bank: &Store, access: &Access, home: &Path) -> Result<Value> {
    let local = local_snapshot(bank, home)?;
    let mut data = json!(local);
    let mut observed = std::collections::BTreeMap::new();
    data["access"] = json!(access);
    let mut warnings = vec![];
    let mut projects = vec![];
    let mut dates = json!({});
    for p in &access.projects {
        let Ok(store) = p.store(bank) else {
            warnings.push(format!("{} · 项目目录不可用", p.name));
            continue;
        };
        if let Ok(n) = daily::count(&store) {
            if n > 0 {
                dates[&p.id] = json!(n);
            }
        }
        match store.all() {
            Ok((records, errors)) => {
                warnings.extend(errors);
                for c in records.into_iter().filter(|c| c.status != "applied") {
                    let mut v = json!(c);
                    v["scopeId"] = json!(p.id);
                    v["scopeName"] = json!(p.name);
                    projects.push(v)
                }
            }
            Err(_) => warnings.push(format!("{} · 项目读取失败", p.name)),
        }
        let _guard = bank.lock()?;
        match work::list(bank, p, &mut observed) {
            Ok(items) => {
                for item in items {
                    let limits = item.task_limits().join(" · ");
                    let changed = chrono::DateTime::from_timestamp(item.updated, 0)
                        .map(|x| x.to_rfc3339())
                        .unwrap_or_default();
                    let c = Card {
                        id: format!("work:{}", item.task),
                        source: "work".into(),
                        author: item.client,
                        status: "local".into(),
                        details: if limits.is_empty() {
                            vec![]
                        } else {
                            vec![("仅限当前任务".into(), limits)]
                        },
                        revision: item.revision,
                        changed,
                        content: model::Content {
                            title: item
                                .summary
                                .lines()
                                .next()
                                .unwrap_or("")
                                .chars()
                                .take(60)
                                .collect(),
                            body: item.summary,
                            kind: "handoff".into(),
                            project: p.name.clone(),
                        },
                        ..Default::default()
                    };
                    let mut v = json!(c);
                    v["scopeId"] = json!(p.id);
                    v["scopeName"] = json!(p.name);
                    projects.push(v);
                }
            }
            Err(_) => warnings.push(format!("{} · 交接读取失败", p.name)),
        }
    }
    data["stamp"] = json!(fingerprint(bank, access)?);
    data["observed"] = json!(observed);
    data["legacyDaily"] = dates;
    data["cards"].as_array_mut().unwrap().extend(projects);
    data["warnings"]
        .as_array_mut()
        .unwrap()
        .extend(warnings.into_iter().map(Value::String));
    Ok(data)
}

fn request(v: Value) -> Result<Value> {
    let action = text(&v, "action")?;
    let input = &v["input"];
    let bank = Store::local()?;
    let home = profile()?;
    let access = Access::load(&bank)?;
    let project = match input["scopeId"].as_str().unwrap_or_default() {
        "" => None,
        id => Some(
            access
                .projects
                .iter()
                .find(|p| p.id == id)
                .ok_or("项目已断开")?,
        ),
    };
    let store = match project {
        Some(p) => p.store(&bank)?,
        None => bank.clone(),
    };
    match action {
        "memory_access" => update_grant(&bank, input),
        "memory_search" => search::lookup(&bank, &access, input),
        "memory_snapshot" => snapshot_all(&bank, &access, &home),
        "memory_feed" => Ok(json!(fingerprint(&bank, &access)?)),
        "memory_source" => Ok(json!(read_source(
            &bank,
            &home,
            text(input, "key")?,
            text(input, "revision")?,
            input.get("files")
        )?)),
        "memory_sources" => {
            let mut cfg: Sources =
                serde_json::from_value(input["sources"].clone()).map_err(|_| "来源配置无效")?;
            cfg.save(&bank)?;
            Ok(json!(true))
        }
        "memory_history" => Ok(json!(store.history(text(input, "id")?)?)),
        "memory_usage" => userbank_memory::usage::history(&bank, &store, text(input, "id")?),
        "memory_retention" => {
            let days = input["days"]
                .as_u64()
                .and_then(|n| u16::try_from(n).ok())
                .ok_or("保留期无效")?;
            userbank_memory::usage::configure(&bank, days)?;
            Ok(json!(true))
        }
        "memory_reveal" => {
            let id = text(input, "id")?;
            if let Some(p) = project {
                let c = store.read(id)?;
                if c.status == "shared" {
                    return Ok(json!(p
                        .root
                        .join("memory/entries")
                        .join(format!("{}.md", c.id))));
                }
            }
            Ok(json!(reveal(store, id.into())?))
        }
        "memory_change" => {
            let req: Change =
                serde_json::from_value(input["change"].clone()).map_err(|_| "变更格式无效")?;
            if req.shared
                && work::forbidden(&format!(
                    "{}\n{}\n{}",
                    req.content.title, req.content.body, req.content.project
                ))
            {
                return Err("请先移除疑似敏感内容".into());
            }
            // Serialize revocation with incoming hooks; stale tasks may not survive withdrawal.
            let _guard = bank.lock()?;
            let current = Access::load(&bank)?;
            if let Some(p) = project {
                if !current.projects.iter().any(|x| x.key() == p.key()) {
                    return Err("授权已变化，请重新打开".into());
                }
            }
            let _other = if project.is_some() {
                Some(store.lock()?)
            } else {
                None
            };
            let withdrawn = match req.op.as_str() {
                "approve" => store
                    .read(&req.id)
                    .is_ok_and(|x| x.action == "edit" || x.action == "forget"),
                "edit" | "archive" | "revert" => store.read(&req.id).is_ok_and(|x| {
                    x.status == "shared"
                        && (req.op != "edit" || !req.shared || x.content != req.content)
                }),
                _ => false,
            };
            if let Some(p) = project.filter(|_| req.shared) {
                durable::check_links(p, &store)?;
            }
            if withdrawn && store.read(&req.id)?.revision == req.revision {
                work::clear(&bank, project)?;
            }
            let card = store.change_locked(req)?;
            if let Some(p) = project.filter(|_| withdrawn || card.status == "shared") {
                durable::refresh_links(p, &store)
                    .map_err(|_| "记录已保存，但项目索引未更新。请检查受管标记")?;
            }
            Ok(json!(card))
        }
        "memory_migrate_daily" => {
            let _guard = bank.lock()?;
            let p = project.ok_or("请指定项目")?;
            if !Access::load(&bank)?
                .projects
                .iter()
                .any(|x| x.key() == p.key())
            {
                return Err("授权已变化".into());
            }
            let _local = store.lock()?;
            Ok(json!(daily::migrate(&store)?))
        }
        "memory_clear_work" => {
            let _guard = bank.lock()?;
            work::clear(&bank, Some(project.ok_or("请指定项目")?))?;
            Ok(json!(true))
        }
        "legacy_local" => legacy::local(
            serde_json::from_value(input["request"].clone()).map_err(|_| "旧库请求无效")?,
        ),
        _ => Err("未知桌面操作".into()),
    }
}

fn run() -> Result<Value> {
    let nonce = std::env::var("AGENTOS_MEMORY_IPC").map_err(|_| "需要桌面连接")?;
    let mut bytes = Vec::new();
    std::io::stdin()
        .take(model::MAX_FILE + 1)
        .read_to_end(&mut bytes)
        .map_err(model::io)?;
    if bytes.len() as u64 > model::MAX_FILE {
        return Err("请求过长".into());
    }
    let input: Value = serde_json::from_slice(&bytes).map_err(|_| "无效请求")?;
    if nonce.len() < 32 || input["nonce"] != nonce {
        return Err("无效的桌面连接".into());
    }
    request(input)
}
fn main() {
    let result = match run() {
        Ok(data) => json!({"ok":true,"data":data}),
        Err(error) => json!({"ok":false,"error":error}),
    };
    println!("{result}");
}
