//! Read source files locally and print JSON. Never modify the input folder.
mod sarif;
mod verify;

use std::{
    env, fs,
    io::{self, Read},
    path::Path,
    process::ExitCode,
};

const USAGE: &str = "Use bib scan <folder>, bib scan <folder> --sarif <file>, bib offer <folder> <call>, bib repair <folder> <call> [cheap|fallback], bib swapOnly <folder> <call>, bib toJs <folder>, or bib verify <receipt>. Use - for a JSON request on stdin.";

fn folder(root: &Path) -> Result<Vec<bib_scan::SourceFile>, String> {
    let mut files = vec![];
    let mut dirs = vec![root.to_path_buf()];
    let mut bytes = 0;
    while let Some(dir) = dirs.pop() {
        for item in fs::read_dir(&dir).map_err(|e| e.to_string())? {
            let item = item.map_err(|e| e.to_string())?;
            let kind = item.file_type().map_err(|e| e.to_string())?;
            let path = item.path();
            if kind.is_dir() {
                if !matches!(
                    item.file_name().to_str(),
                    Some(
                        ".git"
                            | "node_modules"
                            | "target"
                            | "dist"
                            | "build"
                            | ".venv"
                            | "__pycache__"
                    )
                ) {
                    dirs.push(path);
                }
                continue;
            }
            if !kind.is_file() {
                continue;
            }
            if files.len() >= 400 {
                return Err("The folder contains more than 400 files.".into());
            }
            let relative = path
                .strip_prefix(root)
                .map_err(|e| e.to_string())?
                .to_str()
                .ok_or("Unreadable file name.")?
                .replace('\\', "/");
            let file = fs::File::open(path).map_err(|e| format!("{relative}: {e}"))?;
            let mut text = String::new();
            file.take(204801)
                .read_to_string(&mut text)
                .map_err(|e| format!("{relative}: {e}"))?;
            bytes += text.len();
            if text.len() > 204800 || bytes > 1048576 {
                return Err(format!("Size limit reached at {relative}."));
            }
            files.push(bib_scan::SourceFile {
                path: relative,
                text,
            });
        }
    }
    files.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(files)
}

fn run(args: &[String]) -> Result<String, String> {
    if args.is_empty() || args[0] == "--version" {
        return Ok(format!("bib {}", bib_core::VERSION));
    }
    let [op, path, rest @ ..] = args else {
        return Err(USAGE.into());
    };
    let request = if path == "-" {
        let mut s = String::new();
        io::stdin()
            .take(16 * 1024 * 1024)
            .read_to_string(&mut s)
            .map_err(|e| e.to_string())?;
        s
    } else {
        let files = folder(Path::new(path))?;
        let catalogue: serde_json::Value =
            serde_json::from_str(include_str!("../../../packages/catalogue/data/core.json"))
                .map_err(|e| e.to_string())?;
        serde_json::json!({"files":files,"catalogue":catalogue,"callId":rest.first(),"level":rest.get(1)}).to_string()
    };
    bib_scan::run_json(op, &request).map_err(String::from)
}

fn main() -> ExitCode {
    if env::args().nth(1).as_deref() == Some("verify") {
        verify::run();
    }
    let args: Vec<_> = env::args().skip(1).collect();
    if args.first().is_some_and(|op| op == "scan") && args.iter().any(|arg| arg == "--sarif") {
        return match sarif::run(&args[1..]) {
            Ok(code) => ExitCode::from(code),
            Err(e) => {
                eprintln!("{e}");
                ExitCode::from(2)
            }
        };
    }
    match run(&args) {
        Ok(json) => {
            println!("{json}");
            ExitCode::SUCCESS
        }
        Err(e) => {
            eprintln!("{e}");
            ExitCode::FAILURE
        }
    }
}
