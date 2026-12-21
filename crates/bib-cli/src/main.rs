//! Read source files locally and print JSON. Never modify the input folder.
mod sarif;
mod verify;

use std::{
    env,
    io::{self, Read},
    path::Path,
    process::ExitCode,
};

const USAGE: &str = "Use bib scan <folder>, bib scan <folder> --sarif <file>, bib offer <folder> <call>, bib repair <folder> <call> [cheap|fallback], bib swapOnly <folder> <call>, bib toJs <folder>, or bib verify <receipt>. Use - for a JSON request on stdin.";

fn scan_folder(path: &str) -> Result<u8, String> {
    use bib_scan::FileIssue::{CutShort, Failed};
    let catalogue =
        serde_json::from_str(include_str!("../../../packages/catalogue/data/core.json"))
            .map_err(|e| e.to_string())?;
    let report = bib_scan::folder::scan(Path::new(path), &catalogue).map_err(|e| e.to_string())?;
    let incomplete = report
        .skipped
        .iter()
        .any(|item| matches!(item.kind, Some(Failed | CutShort)));
    println!(
        "{}",
        serde_json::to_string(&report).map_err(|e| e.to_string())?
    );
    Ok(if incomplete {
        2
    } else {
        u8::from(report.untraced.is_some())
    })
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
    if let [op, path, ..] = args.as_slice()
        && op == "scan"
        && path != "-"
    {
        let result = if args.iter().any(|arg| arg == "--sarif") {
            sarif::run(&args[1..])
        } else {
            scan_folder(path)
        };
        return match result {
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
            if args.first().is_some_and(|op| op == "scan")
                && serde_json::from_str::<serde_json::Value>(&json)
                    .is_ok_and(|report| report.get("untraced").is_some())
            {
                return ExitCode::FAILURE;
            }
            ExitCode::SUCCESS
        }
        Err(e) => {
            eprintln!("{e}");
            ExitCode::FAILURE
        }
    }
}
