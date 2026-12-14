mod common;
use bib_scan::{Level, RepairOutcome, SourceFile, repair, scan};
use common::{catalogue, fixture};
use sha2::{Digest, Sha256};
use std::{fs, path::Path, process::Command};

fn git(dir: &Path, args: &[&str]) {
    let output = Command::new("git")
        .current_dir(dir)
        .args(["-c", "core.autocrlf=false"])
        .args(args)
        .output()
        .expect("Git installed");
    assert!(
        output.status.success(),
        "{args:?}: {}",
        String::from_utf8_lossy(&output.stderr)
    );
}

fn verify(dir: &Path, files: &[SourceFile], level: Level) -> Vec<SourceFile> {
    let cat = catalogue();
    let id = &scan(files, &cat).calls[0].id;
    let a = repair(files, id, level, &cat);
    let b = repair(files, id, level, &cat);
    assert_eq!(
        serde_json::to_vec(&a).expect("serialized repair"),
        serde_json::to_vec(&b).expect("serialized repair")
    );
    let RepairOutcome::Patched(bib_core::types::Patched {
        files: changed,
        diff,
        patch_sha256,
        ..
    }) = a
    else {
        panic!("{a:?}")
    };
    assert_eq!(
        format!("{:x}", Sha256::digest(diff.as_bytes())),
        patch_sha256
    );
    for f in files {
        fs::write(dir.join(&f.path), f.text.as_bytes()).expect("source file");
    }
    fs::write(dir.join("fix.patch"), diff).expect("patch file");
    git(dir, &["apply", "--check", "fix.patch"]);
    git(dir, &["apply", "fix.patch"]);
    for f in &changed {
        assert_eq!(
            fs::read(dir.join(&f.path)).expect("patched file"),
            f.text.as_bytes()
        );
    }
    changed
}

#[test]
fn git_applies_the_exact_code() {
    let dir = Path::new(env!("CARGO_TARGET_TMPDIR")).join(format!(
        "apply-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    fs::create_dir_all(dir.join("src")).unwrap();
    git(&dir, &["init", "--quiet"]);
    for id in ["S01", "S02", "S03", "S09"] {
        let (mut files, _) = fixture(id);
        for f in &mut files {
            if f.path == "manifest.yml" {
                f.text = f.text.replace("    - read:jira-work\n", "");
            }
        }
        for level in [Level::Cheap, Level::Fallback] {
            verify(&dir, &files, level);
            let mut variant = files.clone();
            for f in &mut variant {
                if f.path.starts_with("src/") {
                    f.text = format!(
                        "\u{feff}// 📋\r\n{}",
                        f.text.trim_end_matches('\n').replace('\n', "\r\n")
                    );
                }
            }
            let applied = verify(&dir, &variant, level);
            for file in &applied {
                if file.path.starts_with("src/") {
                    assert!(file.text.starts_with("\u{feff}// 📋\r\n"));
                    assert!(!file.text.ends_with('\n'));
                    assert!(!file.text.replace("\r\n", "").contains('\n'));
                }
            }
        }
    }
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn large_edits_are_refused() {
    let cat = catalogue();
    let (mut files, _) = fixture("S09");
    for size in [1, 45] {
        let (original, _) = fixture("S09");
        files[0].text = original[0].text.replace(
            "headers:",
            &format!("{}headers:", "// options\n    ".repeat(size)),
        );
        let id = &scan(&files, &cat).calls[0].id;
        match repair(&files, id, Level::Fallback, &cat) {
            RepairOutcome::Patched(_) => assert_eq!(size, 1),
            RepairOutcome::Refused(bib_core::types::Refused { message, .. }) => {
                assert_eq!(size, 45);
                assert!(message.contains("40"));
            }
        }
    }
}
