//! The one engine, for Forge functions and Node.
//!
//! Text goes in and text comes out, always UTF-8 and always in this module's own memory:
//!
//! 1. The host asks for room with `bib_alloc` and writes its text there.
//! 2. It calls an export. The answer is one number: where the answer starts, and how long it is.
//! 3. It reads the answer, then gives both pieces of room back with `bib_free`.
//!
//! Link the unused wasm-bindgen imports to functions that throw. See the parity test.

use std::str::Utf8Error;
mod receipt;

/// The version of the engine, read from the core crate.
pub fn engine_version() -> &'static str {
    bib_core::VERSION
}

/// Gives the host `length` bytes of room to write in.
#[unsafe(no_mangle)]
pub extern "C" fn bib_alloc(length: usize) -> *mut u8 {
    Box::into_raw(vec![0u8; length].into_boxed_slice()).cast()
}

/// Takes a piece of room back.
///
/// # Safety
/// `start` and `length` must be exactly what `bib_alloc` or an answer gave, and each piece goes back once.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bib_free(start: *mut u8, length: usize) {
    // SAFETY: the caller promises that this piece came from a boxed slice of this length.
    drop(unsafe { Box::from_raw(std::ptr::slice_from_raw_parts_mut(start, length)) });
}

/// The engine's version as text.
#[unsafe(no_mangle)]
pub extern "C" fn version() -> u64 {
    answer(engine_version().to_owned())
}

/// Reads the text the host wrote.
///
/// # Safety
/// `start` and `length` must name a piece of room that stays in place, unchanged, while the text is in use.
pub unsafe fn read_text<'a>(start: *const u8, length: usize) -> Result<&'a str, Utf8Error> {
    // SAFETY: the caller promises that the piece is valid for reads.
    std::str::from_utf8(unsafe { std::slice::from_raw_parts(start, length) })
}

/// Leaves a text in memory for the host, and says where it is.
pub fn answer(text: String) -> u64 {
    let (start, length) = hand_over(text);
    pack(start as usize, length)
}

fn hand_over(text: String) -> (*mut u8, usize) {
    let bytes = text.into_bytes().into_boxed_slice();
    let length = bytes.len();
    (Box::into_raw(bytes).cast(), length)
}

/// Start in the high 32 bits, length in the low 32. WebAssembly addresses are 32 bits wide.
fn pack(start: usize, length: usize) -> u64 {
    ((start as u64) << 32) | length as u64
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn says_the_version_of_the_core() {
        assert_eq!(engine_version(), bib_core::VERSION);
        assert_eq!(engine_version(), "0.1.0");
    }

    #[test]
    fn text_comes_back_as_it_went_in() {
        for text in [
            "",
            "a",
            "4,641",
            "caf\u{e9} \u{1f600}\r\n",
            &"x".repeat(200_000),
        ] {
            let (start, length) = hand_over(text.to_owned());
            assert_eq!(length, text.len());
            // SAFETY: `start` and `length` come from `hand_over` above and are given back once.
            unsafe {
                assert_eq!(read_text(start, length), Ok(text));
                bib_free(start, length);
            }
        }
    }

    #[test]
    fn room_holds_what_the_host_writes() {
        let text = "the host writes this \u{2713}";
        let start = bib_alloc(text.len());
        // SAFETY: the room is exactly as long as the text and is given back once.
        unsafe {
            std::ptr::copy_nonoverlapping(text.as_ptr(), start, text.len());
            assert_eq!(read_text(start, text.len()), Ok(text));
            bib_free(start, text.len());
        }
    }

    #[test]
    fn bytes_that_are_not_text_are_refused() {
        let start = bib_alloc(2);
        // SAFETY: two bytes of room, two bytes written, given back once.
        unsafe {
            start.write(0xff);
            start.add(1).write(0xfe);
            assert!(read_text(start, 2).is_err());
            bib_free(start, 2);
        }
    }

    #[test]
    fn start_and_length_fit_in_one_number() {
        assert_eq!(pack(0, 0), 0);
        assert_eq!(pack(1, 2), (1 << 32) | 2);
        assert_eq!(pack(0xffff_ffff, 0xffff_ffff), u64::MAX);
    }
}

// Each operation accepts a UTF-8 JSON request in memory allocated by bib_alloc.
macro_rules! operation {
    ($rust:ident,$js:literal) => {
        /// # Safety
        /// The input must remain readable and unchanged until this call returns.
        #[unsafe(export_name=$js)]
        pub unsafe extern "C" fn $rust(start: *const u8, length: usize) -> u64 {
            // SAFETY: the host owns this block for the duration of the call.
            let result = unsafe { read_text(start, length) }
                .ok()
                .and_then(|s| bib_scan::run_json($js, s).ok());
            answer(result.unwrap_or_else(|| r#"{"error":"Invalid engine request."}"#.into()))
        }
    };
}
operation!(scan, "scan");
operation!(function_names, "functionNames");
operation!(offer, "offer");
operation!(repair, "repair");
operation!(swap_only, "swapOnly");
operation!(to_js, "toJs");
operation!(verdict, "verdict");
operation!(canonical, "canonical");
