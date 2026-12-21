use bib_scan::SourceFile;

pub fn files() -> Vec<SourceFile> {
    let mut files: Vec<_> = ["js", "jsx", "mjs", "cjs", "ts", "tsx", "mts", "cts"]
        .iter()
        .map(|ext| SourceFile {
            path: format!("view.{ext}"),
            text: r#"// requestJira('/rest/api/3/search')
const note = "requestJira('/rest/api/3/search')";
requestJira('/rest/agile/1.0/board/42/backlog');
api.asApp().requestJira(route`/rest/api/3/myself`);"#
                .into(),
        })
        .collect();
    files.push(SourceFile {
        path: "bad.ts".into(),
        text: "function (".into(),
    });
    files.push(SourceFile {
        path: "tool.py".into(),
        text: String::new(),
    });
    files
}
