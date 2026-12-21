use std::{fs, path::Path, process::Command};

#[test]
fn folder_scan_names_exclusions_and_continues_after_a_large_file() {
    let root = Path::new(env!("CARGO_TARGET_TMPDIR")).join("accounting");
    fs::create_dir_all(root.join("node_modules")).unwrap();
    fs::write(root.join("node_modules/lib.js"), "export default 1;").unwrap();
    fs::write(root.join("quiet.ts"), "export const ok = true;").unwrap();
    fs::write(root.join("big.js"), vec![b' '; 204_801]).unwrap();

    let out = Command::new(env!("CARGO_BIN_EXE_bib"))
        .arg("scan")
        .arg(root)
        .output()
        .unwrap();
    assert_eq!(
        out.status.code(),
        Some(2),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let report: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(report["filesFound"], 3);
    assert_eq!(report["readPaths"], serde_json::json!(["quiet.ts"]));
    assert_eq!(report["skipped"][0]["path"], "big.js");
    assert_eq!(report["skipped"][1]["path"], "node_modules/lib.js");
}
