//! Desktop-only adapter for the eight historical SQLite categories.
//! Browsing a missing library is side-effect-free; edits require an optimistic version.
use rusqlite::{
    fallible_iterator::FallibleIterator,
    hooks::{AuthAction, AuthContext, Authorization},
    limits::Limit,
    params,
    types::ValueRef,
    Connection, OpenFlags, TransactionBehavior,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    path::PathBuf,
    time::{Duration, Instant},
};
use userbank_memory::{
    access,
    model::{hash, now, read_file, Result, MAX_BODY},
    store::private_dir,
};

const CATEGORIES: [&str; 8] = [
    "memory",
    "preference",
    "goal",
    "focus",
    "viewpoint",
    "methodology",
    "insight",
    "prediction",
];
#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Query {
    op: String,
    table: String,
    id: i64,
    revision: String,
    content: String,
    keywords: Vec<String>,
    sql: String,
}
fn failure(_: rusqlite::Error) -> String {
    "旧库操作失败，请检查数据库、表名或查询语句".into()
}
fn path_for(create: bool) -> Result<PathBuf> {
    let dir = access::home()?.join("legacy");
    if dir.is_symlink() {
        return Err("旧库目录异常".into());
    }
    let mut locations = vec![dir.clone()];
    if let Ok(exe) = std::env::current_exe() {
        if let Some(bin) = exe.parent() {
            locations.push(bin.into());
            if let Some(parent) = bin.parent() {
                locations.push(parent.into())
            }
        }
    }
    for base in locations {
        let config = base.join("config.json");
        let (file, external) = if config.exists() {
            let options: Value =
                serde_json::from_str(&read_file(&config)?).map_err(|_| "旧库配置无法解析")?;
            let db = &options["database"];
            let folder = PathBuf::from(db["path"].as_str().ok_or("旧库路径缺失")?);
            let name = db["filename"].as_str().unwrap_or("profile_data.db");
            let dest = folder.join(name);
            if !folder.is_absolute()
                || dest.file_name().and_then(|s| s.to_str()) != Some(name)
                || !matches!(
                    dest.extension().and_then(|s| s.to_str()),
                    Some("db" | "sqlite" | "sqlite3")
                )
            {
                return Err("旧库文件名或目录不正确".into());
            }
            (dest, true)
        } else {
            (base.join("profile_data.db"), false)
        };
        if file.is_symlink() {
            return Err("旧库不能为链接".into());
        }
        if file.is_file() {
            return Ok(file);
        }
        if external {
            return Err("找不到指定的外置旧库".into());
        }
    }
    if create {
        private_dir(&dir)?
    }
    Ok(dir.join("profile_data.db"))
}

fn schema(db: &Connection) -> Result<()> {
    // All eight record types have the same editable projection. Additional historical
    // columns in existing databases are untouched by updates.
    for category in CATEGORIES {
        db.execute(&format!("CREATE TABLE IF NOT EXISTS {category}(
         id INTEGER PRIMARY KEY AUTOINCREMENT,content TEXT NOT NULL,keywords TEXT,
         source_app TEXT,privacy_level TEXT DEFAULT 'private',created_time TIMESTAMP,updated_time TIMESTAMP)"),[]).map_err(failure)?;
    }
    Ok(())
}
fn result_rows(stmt: &mut rusqlite::Statement) -> Result<Vec<Value>> {
    let fields = stmt
        .column_names()
        .into_iter()
        .map(str::to_owned)
        .collect::<Vec<_>>();
    if fields.is_empty() || fields.len() > 100 {
        return Err("请减少结果列数".into());
    }
    let mut rows = stmt.query([]).map_err(failure)?;
    let mut result = Vec::new();
    let mut bytes = 0;
    while let Some(row) = rows.next().map_err(failure)? {
        if result.len() >= 5000 {
            return Err("查询超过 5000 行，请加 LIMIT".into());
        }
        let mut data = json!({});
        for (idx, name) in fields.iter().enumerate() {
            data[name] = match row.get_ref(idx).map_err(failure)? {
                ValueRef::Null => Value::Null,
                ValueRef::Real(f) => json!(f),
                ValueRef::Integer(n) => json!(n),
                ValueRef::Text(raw) => json!(String::from_utf8_lossy(raw)),
                ValueRef::Blob(_) => return Err("不展示二进制列".into()),
            }
        }
        bytes += data.to_string().len();
        if bytes > 8 * 1024 * 1024 {
            return Err("查询结果过大，请缩小范围".into());
        }
        result.push(data)
    }
    Ok(result)
}
fn browse(db: &Connection, sql: &str) -> Result<Value> {
    db.pragma_update(None, "query_only", true)
        .map_err(failure)?;
    db.set_limit(Limit::SQLITE_LIMIT_SQL_LENGTH, 32768)
        .map_err(failure)?;
    db.set_limit(Limit::SQLITE_LIMIT_LENGTH, 1024 * 1024)
        .map_err(failure)?;
    let deadline = Instant::now() + Duration::from_secs(2);
    db.progress_handler(2000, Some(move || Instant::now() >= deadline));
    db.authorizer(Some(|ctx: AuthContext<'_>| {
        let valid = match ctx.action {
            AuthAction::Select => true,
            AuthAction::Read { table_name, .. } => CATEGORIES.contains(&table_name),
            AuthAction::Function { function_name } => matches!(
                function_name.to_lowercase().as_str(),
                "count"
                    | "length"
                    | "sum"
                    | "avg"
                    | "min"
                    | "max"
                    | "like"
                    | "upper"
                    | "lower"
                    | "coalesce"
                    | "substr"
                    | "date"
                    | "strftime"
                    | "ifnull"
                    | "trim"
            ),
            _ => false,
        };
        if valid {
            Authorization::Allow
        } else {
            Authorization::Deny
        }
    }));
    let mut batch = rusqlite::Batch::new(db, sql);
    let mut first = batch.next().map_err(failure)?.ok_or("请输入查询")?;
    if !first.readonly() || batch.next().map_err(failure)?.is_some() {
        return Err("仅允许单条只读查询".into());
    }
    let rows = result_rows(&mut first)?;
    Ok(json!({"rowcount":rows.len(),"data":rows}))
}
fn version(row: &Value) -> String {
    hash(row.to_string())
}
fn lookup(db: &Connection, table: &str, id: Option<i64>) -> Result<Vec<Value>> {
    let filter = id.map(|n| format!("WHERE id={n}")).unwrap_or_default();
    let mut stmt=db.prepare(&format!("SELECT id,content,keywords,updated_time,created_time FROM {table} {filter} ORDER BY updated_time DESC,id DESC LIMIT 5000")).map_err(failure)?;
    result_rows(&mut stmt)
}
pub fn local(q: Query) -> Result<Value> {
    let read = matches!(q.op.as_str(), "snapshot" | "query");
    if !read
        && (!(["add", "edit", "delete"].contains(&q.op.as_str()))
            || !CATEGORIES.contains(&q.table.as_str()))
    {
        return Err("未知的旧库操作".into());
    }
    let data = q.content.trim();
    if !read
        && q.op != "delete"
        && (data.is_empty()
            || data.len() > MAX_BODY
            || q.keywords.len() > 128
            || q.keywords.iter().any(|s| s.len() > 512))
    {
        return Err("旧库正文或关键词无效".into());
    }
    let path = path_for(q.op == "add")?;
    let new = !path.exists();
    let mut conn = if new && read {
        Connection::open_in_memory().map_err(failure)?
    } else {
        let flags = match q.op.as_str() {
            "add" => OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_CREATE,
            _ if read => OpenFlags::SQLITE_OPEN_READ_ONLY,
            _ => OpenFlags::SQLITE_OPEN_READ_WRITE,
        };
        Connection::open_with_flags(path, flags | OpenFlags::SQLITE_OPEN_NOFOLLOW)
            .map_err(failure)?
    };
    conn.pragma_update(None, "trusted_schema", false)
        .map_err(failure)?;
    if new {
        schema(&conn)?
    }
    if q.op == "query" {
        return browse(&conn, &q.sql);
    }
    if read {
        let mut tables = json!({});
        for table in CATEGORIES {
            let mut records = lookup(&conn, table, None)?;
            for item in &mut records {
                item["revision"] = json!(version(item));
                item["keywords"] = json!(serde_json::from_str::<Vec<String>>(
                    item["keywords"].as_str().unwrap_or("[]")
                )
                .unwrap_or_default())
            }
            tables[table] = json!(records);
        }
        return Ok(tables);
    }
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(failure)?;
    let table = &q.table;
    if q.op != "add"
        && lookup(&tx, table, Some(q.id))?
            .first()
            .map(version)
            .as_deref()
            != Some(q.revision.as_str())
    {
        return Err("旧库内容已改变，请刷新后重试".into());
    }
    let tags = json!(q.keywords).to_string();
    let n=match q.op.as_str(){
        "add"=>tx.execute(&format!("INSERT INTO {table}(content,keywords,created_time,updated_time,privacy_level,source_app) VALUES (?1,?2,?3,?3,'private','AgentOS')"),params![data,tags,now()]),
        "edit"=>tx.execute(&format!("UPDATE {table} SET content=?1,updated_time=?2,keywords=?3 WHERE id=?4"),params![data,now(),tags,q.id]),
        _=>tx.execute(&format!("DELETE FROM {table} WHERE id=?1"),[q.id])
    }.map_err(failure)?;
    if n != 1 {
        return Err("没有更新目标记录".into());
    }
    tx.commit().map_err(failure)?;
    Ok(json!(true))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn read_only_query_limits_do_not_truncate_a_report_silently() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("test.db");
        let db = Connection::open(&path).unwrap();
        let run = |sql: &str| {
            browse(
                &Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap(),
                sql,
            )
        };
        schema(&db).unwrap();
        db.execute_batch(
            "WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<5001)
            INSERT INTO memory(content) SELECT 'entry-' || i FROM n;",
        )
        .unwrap();
        let rows = run("SELECT id,content FROM memory ORDER BY id LIMIT 5000;").unwrap();
        assert_eq!(rows["rowcount"], 5000);
        assert_eq!(rows["data"][4999]["content"], "entry-5000");
        assert!(run("SELECT * FROM memory").unwrap_err().contains("5000"));
        assert!(run("SELECT 1; SELECT 2;").is_err());
        assert!(run("DELETE FROM memory").is_err());
        assert_eq!(
            run("SELECT count(*) AS n FROM memory").unwrap()["data"][0]["n"],
            5001
        );
    }
}
