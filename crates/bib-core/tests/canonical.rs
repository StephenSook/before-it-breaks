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
fn numbers_have_one_spelling_per_javascript_value() {
    for valid in ["0.000001", "-0.0000012", "5e-324", "1e-7", "-0", "NaN"] {
        let tag = format!(r#"["n","{valid}"]"#);
        assert_eq!(canonical(&tag).as_ref(), Ok(&tag));
    }
    for bad in [
        "1.0",
        "0e1",
        "1e-6",
        "1e-400",
        "0.10000000000000001",
        "-0.0",
    ] {
        assert!(canonical(&format!(r#"["n","{bad}"]"#)).is_err(), "{bad}");
    }
}

#[test]
fn only_dates_the_box_can_write_have_a_canonical_form() {
    for date in [
        "2000-02-29T23:59:59.999Z",
        "0000-02-29T00:00:00.000Z",
        "-000001-01-01T00:00:00.000Z",
        "-271821-04-20T00:00:00.000Z",
        "+275760-09-13T00:00:00.000Z",
    ] {
        let tag = format!(r#"["d","{date}"]"#);
        assert_eq!(canonical(&tag).as_ref(), Ok(&tag));
    }
    for bad in [
        "not a date",
        "1900-02-29T00:00:00.000Z",
        "2020-02-29T00:00:00Z",
        "2020-02-29T24:00:00.000Z",
        "2020-04-31T00:00:00.000Z",
        "2020-05-01T00:60:00.000Z",
        "2020-05-01T00:00:60.000Z",
        "2020-05-01T00:00:00.000x",
        "+002020-05-01T00:00:00.000Z",
        "-000000-01-01T00:00:00.000Z",
        "-271821-04-19T23:59:59.999Z",
        "+275760-09-13T00:00:00.001Z",
    ] {
        assert!(canonical(&format!(r#"["d","{bad}"]"#)).is_err(), "{bad}");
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
fn a_long_name_is_not_copied_for_each_matching_item() {
    use std::time::{Duration, Instant};

    let name = "a".repeat(1_000_000);
    let prefix = r#"["z"],"#.repeat(165_000);
    let answer = |tag| format!(r#"["o",[["{name}",["a",[{prefix}["{tag}"]]]]]]"#);
    let (old, new) = (answer("z"), answer("u"));
    let start = Instant::now();
    let diff = first_difference(&old, &new).expect("the last item differs");
    let elapsed = start.elapsed();
    assert_eq!(diff.path, format!("{name}[165000]"));
    assert_eq!(diff.old, "null");
    assert_eq!(diff.new, "undefined");
    assert!(
        elapsed < Duration::from_secs(1),
        "comparison took {elapsed:?}"
    );
}

#[test]
fn reports_the_first_changed_value_and_the_real_path() {
    let old = r#"["o",[["issues",["a",[["z"],["u"],["b",true],["o",[["key",["s","A"]]]]]]]]]"#;
    let new = old.replace("\"A\"", "\"B\"");
    let diff = first_difference(old, &new).expect("key differs");
    assert_eq!(diff.path, "issues[3].key");
    assert_eq!(diff.old, r#""A""#);
    assert_eq!(diff.new, r#""B""#);
    for (a, b, path) in [
        (r#"["o",[["k",["u"]]]]"#, r#"["o",[]]"#, "k"),
        (
            r#"["o",[["a.b",["z"]]]]"#,
            r#"["o",[["a.b",["u"]]]]"#,
            r#"["a.b"]"#,
        ),
        (r#"["a",[["s","x"],["z"]]]"#, r#"["a",[["s","x"]]]"#, "[1]"),
        (r#"["n","0"]"#, r#"["n","-0"]"#, "the whole answer"),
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

#[test]
fn a_lost_name_comes_before_an_added_one() {
    let old = r#"["o",[["issues",["a",[]]],["total",["n","4641"]]]]"#;
    let new = r#"["o",[["isLast",["b",true]],["issues",["a",[]]]]]"#;
    let lost = first_difference(old, new).expect("the total is gone");
    assert_eq!(
        (lost.path.as_str(), lost.old.as_str(), lost.new.as_str()),
        ("total", "4641", "not there")
    );
    // With nothing lost, the added one is named.
    let more = first_difference(r#"["o",[]]"#, new).expect("two names are new");
    assert_eq!((more.path.as_str(), more.new.as_str()), ("isLast", "true"));
}

#[test]
fn a_person_can_read_both_values() {
    for (value, words) in [
        (r#"["u"]"#, "undefined"),
        (r#"["z"]"#, "null"),
        (r#"["b",false]"#, "false"),
        (r#"["n","4641"]"#, "4641"),
        (r#"["s","4641"]"#, r#""4641""#),
        (
            r#"["d","2026-12-14T00:00:00.000Z"]"#,
            "2026-12-14T00:00:00.000Z",
        ),
        (r#"["a",[["z"],["z"]]]"#, "a list of 2"),
        (r#"["o",[["k",["z"]]]]"#, "an object with 1 name"),
    ] {
        let d = first_difference(value, r#"["n","1"]"#).expect("another value");
        assert_eq!(d.old, words);
    }
}

#[test]
fn says_what_it_can_not_compare() {
    for (value, words) in [
        (r#"["x","a Map"]"#, "a Map"),
        (r#"["a",[["o",[["k",["x","a function"]]]]]]"#, "a function"),
        (r#"["x",""]"#, "a kind of value we do not know"),
        (r#"["q","5"]"#, "a kind of value we do not know"),
        (r#"["o",[["k",["z"]],["k",["u"]]]]"#, "one name twice"),
        ("not json", "something too deep or too broken to read"),
    ] {
        assert_eq!(canonical(value).expect_err("no exact text").why, words);
    }
    let long = format!(r#"["x","{}"]"#, "\u{e9}".repeat(500));
    assert_eq!(
        canonical(&long)
            .expect_err("no exact text")
            .why
            .chars()
            .count(),
        60
    );
}
