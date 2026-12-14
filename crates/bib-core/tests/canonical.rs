use bib_core::{canonical, first_difference};
use std::collections::HashSet;

#[test]
fn distinct_values_and_real_marker_objects_never_collapse() {
    let inputs = [
        r#"["u"]"#,
        r#"["z"]"#,
        r#"["s",""]"#,
        r#"["n","0"]"#,
        r#"["n","-0"]"#,
        r#"["n","NaN"]"#,
        r#"["s","NaN"]"#,
        r#"["b",false]"#,
        r#"["o",[["$",["s","missing"]]]]"#,
        r#"["a",[["s","u"]]]"#,
        r#"["o",[]]"#,
        r#"["a",[]]"#,
        r#"["d","2027-01-30T00:00:00.000Z"]"#,
        r#"["s","2027-01-30T00:00:00.000Z"]"#,
    ];
    let outputs: HashSet<_> = inputs
        .iter()
        .map(|s| canonical(s).expect("valid tag"))
        .collect();
    assert_eq!(outputs.len(), inputs.len());
}

#[test]
fn compact_sorted_text_preserves_lists_and_unicode_bytes() {
    // U+E000 sorts before U+10000 in UTF-8 and after it in UTF-16.
    let input = r#" [ "o", [["\ud800\udc00",["s","a\nb"]],["\ue000",["a",[["n","2"],["n","1"]]]],["a",["o",[["z",["u"]],["k",["b",true]]]]]] ] "#;
    let expected = r#"["o",[["a",["o",[["k",["b",true]],["z",["u"]]]]],["",["a",[["n","2"],["n","1"]]]],["𐀀",["s","a\nb"]]]]"#;
    assert_eq!(canonical(input).as_deref(), Ok(expected));
    assert_eq!(canonical(expected).as_deref(), Ok(expected));
    assert_eq!(first_difference(input, expected), None);
    let reordered = expected.replace(r#"["n","2"],["n","1"]"#, r#"["n","1"],["n","2"]"#);
    assert_ne!(canonical(&reordered), canonical(expected));
}

#[test]
fn reject_invalid_text_at_any_level() {
    for valid in [
        r#"["n","9007199254740991"]"#,
        r#"["n","-9007199254740991"]"#,
        r#"["n","1e-7"]"#,
        r#"["n","0.125"]"#,
    ] {
        assert_eq!(canonical(valid).as_deref(), Ok(valid));
    }
    for bad in [
        "",
        "null",
        "{}",
        "[]",
        "[1]",
        r#"["u",null]"#,
        r#"["z",1]"#,
        r#"["b",0]"#,
        r#"["s"]"#,
        r#"["s",0]"#,
        r#"["s","\ud800"]"#,
        r#"["n",0]"#,
        r#"["d",123]"#,
        r#"["n","9007199254740992"]"#,
        r#"["n","-9007199254740992"]"#,
        r#"["n","9007199254740993"]"#,
        r#"["n","9.1e15"]"#,
        r#"["n","1e500"]"#,
        r#"["n","no"]"#,
        r#"["n",""]"#,
        r#"["n","01"]"#,
        r#"["n"," 2"]"#,
        r#"["x","function"]"#,
        r#"["?"]"#,
        r#"["a",{}]"#,
        r#"["o",{}]"#,
        r#"["o",[[1,["s","x"]]]]"#,
        r#"["o",[["a",["s","x"],2]]]"#,
        r#"["o",[["a",["u"]],["b",["z"]],["\u0061",["u"]]]]"#,
        r#"["a",[],false]"#,
        r#"["z"] garbage"#,
    ] {
        assert!(canonical(bad).is_err(), "accepted {bad}");
        assert!(
            canonical(&format!(r#"["o",[["nested",["a",[{bad},["u"]]]]]]"#)).is_err(),
            "nested {bad}"
        );
        assert_eq!(first_difference(bad, r#"["u"]"#), None);
    }
}

#[test]
fn excessive_nesting_is_refused_even_on_a_small_stack() {
    let nest = |n| format!(r#"{}["z"]{}"#, r#"["a",["#.repeat(n), "]]".repeat(n));
    assert!(canonical(&nest(12)).is_ok());
    let huge = nest(50_000);
    assert!(canonical(&huge).is_err());
    assert_eq!(first_difference(&huge, &huge), None);
}

#[test]
fn reports_the_first_changed_value_and_the_real_path() {
    let old = r#"["o",[["issues",["a",[["z"],["u"],["b",true],["o",[["key",["s","A"]]]]]]]]]"#;
    let new = old.replace("\"A\"", "\"B\"");
    let diff = first_difference(old, &new).expect("key differs");
    assert_eq!(diff.path, "issues[3].key");
    assert_eq!(diff.old, r#"["s","A"]"#);
    assert_eq!(diff.new, r#"["s","B"]"#);
    for (a, b, path) in [
        (r#"["o",[["k",["u"]]]]"#, r#"["o",[]]"#, "k"),
        (
            r#"["o",[["z",["z"]]]]"#,
            r#"["o",[["a.b",["u"]]]]"#,
            r#"["a.b"]"#,
        ),
        (r#"["a",[["s","x"],["z"]]]"#, r#"["a",[["s","x"]]]"#, "[1]"),
        (r#"["n","0"]"#, r#"["n","-0"]"#, "$"),
    ] {
        let d = first_difference(a, b).expect("a real difference");
        assert_eq!(d.path, path);
        assert_ne!(d.old, d.new);
        let reversed = first_difference(b, a).expect("reversed difference");
        assert_eq!(reversed.path, path);
        assert_eq!(reversed.old, d.new);
        assert_eq!(reversed.new, d.old);
    }
}
