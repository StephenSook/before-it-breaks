use bib_scan::{Catalogue, SourceFile, scan};
use proptest::{
    prelude::*,
    test_runner::{Config, TestRunner},
};
use std::{sync::mpsc, thread, time::Duration};

#[test]
fn arbitrary_source_on_a_bounded_stack() {
    let (tx, rx) = mpsc::channel();
    let worker=thread::Builder::new().stack_size(4*1024*1024).spawn(move || {
        let cat:Catalogue=serde_json::from_str(include_str!("../../../packages/catalogue/data/core.json")).expect("core catalogue");
        let mut runner=TestRunner::new(Config{cases:256,failure_persistence:None,..Config::default()});
        let input=prop_oneof![
            any::<String>(),
            prop::collection::vec(any::<char>(),0..2048).prop_map(|s|s.into_iter().collect::<String>()),
            ("[a-zA-Z_$]{1,12}","[0-9]{1,10}").prop_map(|(v,n)|format!("async function q(){{ const {v}=await requestJira('/rest/agile/1.0/sprint/{n}/issue');return (await {v}.json()).issues;}}")),
            (prop::sample::select(vec!["(","[","new ","a?.","void ","a => ","!","\n!","x+\n"]),0..4096usize).prop_map(|(s,n)|s.repeat(n)+"x"),
        ];
        let result=runner.run(&(input,prop::sample::select(vec!["js","jsx","ts","tsx","mjs","cjs","mts","cts"])),|(text,ext)|{
            let files=[SourceFile{path:format!("in.{ext}"),text},SourceFile{path:"control.js".into(),text:"requestJira('/rest/api/3/search')".into()}];
            let report=scan(&files,&cat);
            prop_assert_eq!(report.files_found,2);
            prop_assert_eq!(report.files_read+report.skipped.len() as u64,2);
            prop_assert!(report.calls.iter().any(|c|c.file=="control.js"));
            Ok(())
        });
        tx.send(result).expect("test still running");
    }).expect("worker thread");
    rx.recv_timeout(Duration::from_secs(30))
        .expect("finder timed out or exited")
        .expect("generated input");
    worker.join().unwrap();
}
