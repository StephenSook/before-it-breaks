use bib_scan::{SourceFile, to_js};

#[test]
fn run_typed_modules_in_plain_javascript() {
    let files = [
        SourceFile {
            path: "src/view.tsx".into(),
            text: r#"
import { twice } from './math.js'
import { start } from './shared'
const React={ createElement(tag:string, props:unknown, child:number){ return [tag, child] } }
export const panel = <div>{twice(start)}</div>
"#
            .into(),
        },
        SourceFile {
            path: "src/math.ts".into(),
            text: "export function twice(n:number):number{return n*2}".into(),
        },
        SourceFile {
            path: "src/shared/index.ts".into(),
            text: "export const start: number = 21".into(),
        },
    ];
    let js = to_js(&files);
    assert_eq!(js.len(), 3);
    for (f, original) in js.iter().zip(&files) {
        assert_eq!(f.path, original.path);
    }
    let output = std::process::Command::new("node")
        .args([
            "--experimental-vm-modules",
            "-e",
            r#"
const vm = require("node:vm"), path = require("node:path").posix;
const files = JSON.parse(process.argv[1]);
const modules = new Map(files.map(f=>[f.path,new vm.SourceTextModule(f.text,{identifier:f.path})]));
(async()=>{
    const root=modules.get(files[0].path);
    await root.link((spec,ref)=>modules.get(path.join(path.dirname(ref.identifier),spec)));
    await root.evaluate();
    console.log(JSON.stringify(root.namespace.panel));
})().catch(e=>{console.error(e);process.exitCode=1;});
"#,
            &serde_json::to_string(&js).unwrap(),
        ])
        .output()
        .expect("Node");
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    assert_eq!(
        String::from_utf8_lossy(&output.stdout).trim(),
        r#"["div",42]"#
    );
}
