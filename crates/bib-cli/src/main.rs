//! Read source files locally and print JSON. Never modify the input folder.
mod sarif;
mod verify;

use std::{
    env,
    io::{self, Read},
    path::Path,
    process::ExitCode,
};

const USAGE: &str = "Use bib scan <folder|-> [--strict], bib scan <folder> --sarif <file> [--strict], bib offer <folder> <call>, bib repair <folder> <call> [cheap|fallback], bib swapOnly <folder> <call>, bib toJs <folder>, or bib verify <receipt>. Use - for a JSON request on stdin.";

fn stdin() -> Result<String, String> {
    let mut input = String::new();
    io::stdin()
        .take(16 * 1024 * 1024)
        .read_to_string(&mut input)
        .map_err(|e| e.to_string())?;
    Ok(input)
}

#[derive(serde::Deserialize)]
struct ScanInput {
    files: Vec<bib_scan::SourceFile>,
    catalogue: bib_scan::Catalogue,
}

fn scan(mut args: Vec<String>) -> Result<u8, String> {
    use bib_scan::FileIssue::{CutShort, Failed};
    let strict = args.iter().position(|arg| arg == "--strict");
    if let Some(i) = strict {
        args.remove(i);
    }
    if args.iter().any(|arg| arg == "--sarif") {
        return sarif::run(&args, strict.is_some());
    }
    let [path] = args.as_slice() else {
        return Err(USAGE.into());
    };
    let (report, catalogue) = if path == "-" {
        let input: ScanInput =
            serde_json::from_str(&stdin()?).map_err(|_| "Invalid scan request.")?;
        (
            bib_scan::scan(&input.files, &input.catalogue),
            input.catalogue,
        )
    } else {
        if path.starts_with("--") {
            return Err(USAGE.into());
        }
        let catalogue =
            serde_json::from_str(include_str!("../../../packages/catalogue/data/core.json"))
                .map_err(|e| e.to_string())?;
        (
            bib_scan::folder::scan(Path::new(path), &catalogue).map_err(|e| e.to_string())?,
            catalogue,
        )
    };
    println!(
        "{}",
        serde_json::to_string(&report).map_err(|e| e.to_string())?
    );
    if report
        .skipped
        .iter()
        .any(|item| matches!(item.kind, Some(Failed | CutShort)))
    {
        return Ok(2);
    }
    Ok(u8::from(
        sarif::stopping(&report, &catalogue)? || (strict.is_some() && report.untraced.is_some()),
    ))
}

fn run(args: &[String]) -> Result<String, String> {
    if args.is_empty() || args[0] == "--version" {
        return Ok(format!("bib {}", bib_core::VERSION));
    }
    let [op, path, rest @ ..] = args else {
        return Err(USAGE.into());
    };
    let request = if path == "-" {
        stdin()?
    } else {
        let files = bib_scan::folder::sources(Path::new(path)).map_err(|e| e.to_string())?;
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
    if args.first().is_some_and(|op| op == "scan") {
        return match scan(args.into_iter().skip(1).collect()) {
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
