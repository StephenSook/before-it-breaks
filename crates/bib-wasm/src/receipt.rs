//! JSON in and out. The host signs the decoded bytes from sign_text.
use super::{answer, read_text};
use bib_core::{receipt as core, types::Receipt};

const BAD: &str = "Check the receipt fields.";

fn facts(input: &str) -> Result<Receipt, &'static str> {
    serde_json::from_str(input).map_err(|_| BAD)
}

fn body(input: &str) -> Result<String, &'static str> {
    serde_json::to_string(&core::build_body(&facts(input)?)?).map_err(|_| BAD)
}

fn to_sign(input: &str) -> Result<String, &'static str> {
    serde_json::to_string(&core::sign_text(&facts(input)?)?).map_err(|_| BAD)
}

fn encode(input: &str) -> Result<String, &'static str> {
    serde_json::to_string(&core::fragment(&facts(input)?)?).map_err(|_| BAD)
}

fn decode(input: &str) -> Result<String, &'static str> {
    let text: String = serde_json::from_str(input).map_err(|_| BAD)?;
    let facts = core::short_decode(&core::from_fragment(&text)?)?;
    serde_json::to_string(&facts).map_err(|_| BAD)
}

macro_rules! export {
    ($name:ident, $run:path) => {
        /// # Safety
        /// Pass a live buffer from bib_alloc. Release both buffers with bib_free.
        #[unsafe(no_mangle)]
        pub unsafe extern "C" fn $name(start: *const u8, length: usize) -> u64 {
            // SAFETY: the host keeps this buffer alive until the call returns.
            let result = unsafe { read_text(start, length) }.map_err(|_| BAD).and_then($run);
            answer(result.unwrap_or_else(|error| serde_json::json!({ "error": error }).to_string()))
        }
    };
}

export!(build_body, body);
export!(sign_text, to_sign);
export!(short_encode, encode);
export!(short_decode, decode);
export!(check, core::check_json);
