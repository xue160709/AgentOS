//! One-time, owner-initiated migration. Never run during project creation or a hook.
//! Keep the old bytes outside the project and compare both copies before retiring a source.
use chrono::NaiveDate;
use std::{fs, path::Path};
use userbank_memory::{
    model::*,
    store::{private_dir, Store},
};

fn files(root: &Path) -> Result<Vec<String>> {
    if !root.try_exists().map_err(io)? {
        return Ok(Vec::new());
    }
    if !root.symlink_metadata().map_err(io)?.is_dir() {
        return Err("日报目录不可用".into());
    }
    let mut files = vec![];
    for e in fs::read_dir(root).map_err(io)? {
        let e = e.map_err(io)?;
        let n = e.file_name().to_string_lossy().to_string();
        if n.len() == 13
            && n.strip_suffix(".md")
                .is_some_and(|d| NaiveDate::parse_from_str(d, "%Y-%m-%d").is_ok())
            && e.file_type().map_err(io)?.is_file()
        {
            files.push(n)
        }
    }
    files.sort();
    Ok(files)
}

pub fn count(store: &Store) -> Result<usize> {
    Ok(files(store.project.as_deref().ok_or("未选择项目")?)?.len())
}

fn copy_if_missing(path: &Path, bytes: &str) -> Result<()> {
    if !path.try_exists().map_err(io)? {
        if path.is_symlink() {
            return Err("无法迁移到链接".into());
        }
        let parent = path.parent().ok_or("无效路径")?;
        let mut stage = tempfile::NamedTempFile::new_in(parent).map_err(io)?;
        std::io::Write::write_all(&mut stage, bytes.as_bytes()).map_err(io)?;
        stage.as_file().sync_all().map_err(io)?;
        stage.persist_noclobber(path).map_err(|e| io(e.error))?;
    }
    if read_file(path)? != bytes {
        return Err("旧日报或目标已变化，未覆盖原件".into());
    }
    Ok(())
}
pub fn migrate(store: &Store) -> Result<usize> {
    let root = store.project.as_deref().ok_or("未选择项目")?;
    let list = files(root)?;
    if list.is_empty() {
        return Ok(0);
    }
    let daily = root.join("daily");
    let backup = store.root.join("daily-backup");
    private_dir(&daily)?;
    private_dir(&backup)?;
    let mut count = 0;
    for file in list {
        let old = root.join(&file);
        let bytes = read_file(&old)?;
        let digest = hash(&bytes);
        let tag = format!(
            "{}.legacy-{}.md",
            file.trim_end_matches(".md"),
            &digest[..16]
        );
        copy_if_missing(&backup.join(&tag), &bytes)?;
        let main = daily.join(&file);
        let target = if main.try_exists().map_err(io)? && read_file(&main)? != bytes {
            daily.join(tag)
        } else {
            main
        };
        copy_if_missing(&target, &bytes)?;
        if read_file(&old)? != bytes {
            return Err("原件已修改，本次未迁出".into());
        }
        fs::remove_file(&old).map_err(io)?;
        count += 1;
    }
    Ok(count)
}
