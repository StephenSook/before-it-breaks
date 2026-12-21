pub fn cases() -> [(&'static str, String, &'static str); 6] {
    [
        (
            "data.txt",
            "requestJira('/rest/api/3/search')".into(),
            "JavaScript",
        ),
        ("big.ts", " ".repeat(204_801), "large"),
        (
            "deep.js",
            format!("{}a{}", "(".repeat(200), ")".repeat(200)),
            "deep",
        ),
        (
            "objects.js",
            format!("let a = 0{}", " + {}".repeat(600)),
            "deep",
        ),
        ("bad.ts", "// good\nconst x = ;".into(), "line 2"),
        ("invalid.js", "const a = 1;\nconst a = 2;".into(), "line 2"),
    ]
}
