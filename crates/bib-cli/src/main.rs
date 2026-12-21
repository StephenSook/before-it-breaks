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

fn scan_folder(path: &str, strict: bool) -> Result<u8, String> {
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
        u8::from(strict && report.untraced.is_some())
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
    let mut args: Vec<_> = env::args().skip(1).collect();
    let strict =
        args.first().is_some_and(|op| op == "scan") && args.iter().any(|a| a == "--strict");
    if strict {
        args.retain(|a| a != "--strict");
    }
    if let [op, path, ..] = args.as_slice()
        && op == "scan"
        && path != "-"
    {
        let result = if args.iter().any(|arg| arg == "--sarif") {
            sarif::run(&args[1..], strict)
        } else {
            scan_folder(path, strict)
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
            // Stdin still uses the engine's JSON protocol, including its error status.
            if strict
                && serde_json::from_str::<bib_scan::ScanReport>(&json)
                    .is_ok_and(|report| report.untraced.is_some())
            {
                ExitCode::FAILURE
            } else {
                ExitCode::SUCCESS
            }
        }
        Err(e) => {
            eprintln!("{e}");
            ExitCode::FAILURE
        }
    }
}
