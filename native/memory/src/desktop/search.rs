//! 用户主动查找长期记忆，只返回命中条目的摘要。Bot、Hook 与只读资料不接入此入口。
use super::{physical, text, Access, Path, Result, Store};
use serde_json::{json, Value};

pub fn lookup(bank: &Store, access: &Access, input: &Value) -> Result<Value> {
    let query = text(input, "query")?.to_lowercase();
    let terms: Vec<_> = query.split_whitespace().collect();
    // The phone agent is a model caller, never the owner's private desktop search.
    let assistant = input["sharedOnly"].as_bool().unwrap_or(false);
    let archived = input["includeArchived"].as_bool().unwrap_or(false);
    let since = input["since"].as_i64().unwrap_or_default();
    let mut matches = Vec::new();
    let mut connected = false;
    let mut partial = false;
    let mut collect = |store: &Store, id: Option<&str>| -> Result<bool> {
        let (records, errors) = store.all()?;
        for card in records {
            if assistant && card.status != "shared" {
                continue;
            }
            let is_archived = card.status == "archived";
            if !(matches!(card.status.as_str(), "private" | "shared") || (archived && is_archived))
            {
                continue;
            }
            let updated = chrono::DateTime::parse_from_rfc3339(&card.changed)
                .map(|t| t.timestamp_millis())
                .unwrap_or_default();
            if updated < since {
                continue;
            }
            let note = card.content;
            let title = note.title.to_lowercase();
            let content = format!("{} {} {}", title, note.body, note.project).to_lowercase();
            if terms.iter().all(|term| content.contains(term))
                || (assistant && !title.is_empty() && query.contains(&title))
                || (assistant
                    && id.is_some()
                    && matches!(title.as_str(), "项目定位" | "项目职责" | "项目能力"))
            {
                let mut hit = json!({
                    "id": card.id, "kind": note.kind, "title": note.title,
                    "snippet": note.body.chars().take(140).collect::<String>(),
                    "updatedAt": updated, "archived": is_archived
                });
                if let Some(scope) = id {
                    hit["scopeId"] = json!(scope);
                }
                matches.push((title == query, title.contains(&query), updated, hit));
            }
        }
        Ok(!errors.is_empty())
    };
    match text(input, "source")? {
        "personal" => {
            if assistant && !access.personal {
                return Err("个人记忆未授权".into());
            }
            connected = true;
            partial = collect(bank, None)?;
        }
        "project" => {
            // 同名、同 ID 但根目录不同，或已撤销的项目都不能返回内容。
            for requested in input["projects"].as_array().ok_or("请选择项目")? {
                let Some(p) = access.projects.iter().find(|p| requested["id"] == p.id) else {
                    continue;
                };
                if !physical(Path::new(text(requested, "root")?)).is_ok_and(|root| root == p.root) {
                    partial = true;
                    continue;
                }
                connected = true;
                partial |= p
                    .store(bank)
                    .and_then(|s| collect(&s, Some(&p.id)))
                    .unwrap_or(true);
            }
        }
        _ => return Err("请选择记忆来源".into()),
    }
    matches.sort_by_key(|m| std::cmp::Reverse((m.0, m.1, m.2)));
    let items: Vec<_> = matches.into_iter().take(32).map(|m| m.3).collect();
    let mut response = json!({ "items": items, "partial": partial, "connected": connected });
    if assistant {
        response["sharedOnly"] = json!(true);
    }
    Ok(response)
}
