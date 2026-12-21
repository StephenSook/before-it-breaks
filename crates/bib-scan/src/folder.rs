//! Local folder input. Count excluded paths without opening their contents or following links.
use crate::{Catalogue, FILE_BYTES, FileIssue, ScanReport, ScanReportSkipped, SourceFile, parse};
use std::{
    fs,
    io::{self, Read},
    path::Path,
};

pub const BUILT: [&str; 7] = [
    ".git",
    "node_modules",
    "target",
    "dist",
    "build",
    ".venv",
    "__pycache__",
];

fn issue(path: String, kind: FileIssue, why: impl Into<String>) -> ScanReportSkipped {
    ScanReportSkipped {
        path,
        kind: Some(kind),
        why: why.into(),
    }
}

fn read(path: &Path) -> io::Result<Vec<u8>> {
    let mut data = Vec::new();
    fs::File::open(path)?
        .take(FILE_BYTES as u64 + 1)
        .read_to_end(&mut data)?;
    Ok(data)
}

// Only a scan needs the names under excluded directories. Other commands
// need the full original input (including JSON) or an error, never a subset.
fn names(root: &Path, mut skipped: Option<&mut Vec<ScanReportSkipped>>) -> io::Result<Vec<String>> {
    let mut dirs = vec![(root.to_owned(), false)];
    let mut paths = Vec::new();
    while let Some((dir, excluded)) = dirs.pop() {
        for entry in fs::read_dir(dir)? {
            let entry = entry?;
            let kind = entry.file_type()?;
            let path = entry.path();
            if kind.is_dir() {
                let tool = entry
                    .file_name()
                    .to_str()
                    .is_some_and(|s| BUILT.contains(&s));
                if !tool || skipped.is_some() {
                    dirs.push((path, excluded || tool));
                }
                continue;
            }
            let name = path
                .strip_prefix(root)
                .expect("child of root")
                .to_str()
                .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "Unreadable file name."))?
                .replace(std::path::MAIN_SEPARATOR, "/");
            if kind.is_file() && !excluded {
                paths.push(name);
            } else if let Some(rows) = &mut skipped {
                let why = if kind.is_symlink() {
                    "A link"
                } else if excluded {
                    "A tool folder"
                } else {
                    "Not a regular file"
                };
                rows.push(issue(name, FileIssue::Skipped, why));
            }
        }
    }
    paths.sort();
    Ok(paths)
}

/// Inputs for offer, repair, swapOnly and toJs. Stop on the first failed read.
pub fn sources(root: &Path) -> io::Result<Vec<SourceFile>> {
    let paths = names(root, None)?;
    if paths.len() > crate::SCAN_FILES {
        return Err(io::Error::other("The folder contains more than 400 files."));
    }
    let mut files = Vec::new();
    let mut bytes = 0;
    for path in paths {
        let data = read(&root.join(&path)).map_err(|e| io::Error::other(format!("{path}: {e}")))?;
        bytes += data.len();
        if data.len() > FILE_BYTES || bytes > crate::SCAN_BYTES {
            return Err(io::Error::other(format!("Size limit reached at {path}.")));
        }
        let text = String::from_utf8(data).map_err(|e| io::Error::other(format!("{path}: {e}")))?;
        files.push(SourceFile { path, text });
    }
    Ok(files)
}

/// Read in path order so the same files reach the limits on every filesystem.
pub fn scan(root: &Path, catalogue: &Catalogue) -> io::Result<ScanReport> {
    let mut skipped = Vec::new();
    let paths = names(root, Some(&mut skipped))?;
    let mut files = Vec::new();
    let mut bytes = 0;
    for path in paths {
        let mut file = SourceFile {
            path,
            text: String::new(),
        };
        if !parse::is_manifest(&file) && parse::source_type(&file).is_none() {
            skipped.push(issue(file.path, FileIssue::Skipped, parse::NOT_CODE));
            continue;
        }
        if let Some(why) = crate::limit(0, files.len(), bytes) {
            skipped.push(issue(file.path, FileIssue::CutShort, why));
            continue;
        }
        let data = match read(&root.join(&file.path)) {
            Ok(data) => data,
            Err(e) => {
                skipped.push(issue(file.path, FileIssue::Failed, e.to_string()));
                continue;
            }
        };
        if data.len() <= FILE_BYTES {
            bytes += data.len();
        }
        if let Some(why) = crate::limit(data.len(), files.len(), bytes) {
            skipped.push(issue(file.path, FileIssue::CutShort, why));
            continue;
        }
        match String::from_utf8(data) {
            Ok(text) => {
                file.text = text;
                files.push(file);
            }
            Err(_) => skipped.push(issue(file.path, FileIssue::Failed, "Not UTF-8 text")),
        }
    }
    let mut report = crate::scan(&files, catalogue);
    report.files_found += skipped.len() as u64;
    report.skipped.extend(skipped);
    report.skipped.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(report)
}
