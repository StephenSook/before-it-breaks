//! Verify an unpadded fragment, a link or a binary file without a network request.
use bib_core::receipt::{Keys, MAX_BYTES, Report, from_fragment, inspect};
use std::{
    fs::File,
    io::Read,
    process::exit,
    time::{SystemTime, UNIX_EPOCH},
};

const USAGE: &str = "Use bib verify <receipt> or bib verify --file <path>. Add --trusted-key NAME=PUBLIC_KEY to use only that key.";

fn verify() -> Result<Report, &'static str> {
    let mut args = std::env::args().skip(2);
    let mut pin = None;
    let mut bytes = None;
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--trusted-key" if pin.is_none() => {
                let key = args.next().ok_or(USAGE)?;
                let (name, value) = key.split_once('=').ok_or(USAGE)?;
                pin = Some(Keys::from([(name.to_owned(), value.to_owned())]));
            }
            "--file" if bytes.is_none() => {
                let mut buf = Vec::new();
                File::open(args.next().ok_or(USAGE)?)
                    .map_err(|_| "Could not open the receipt file.")?
                    .take(MAX_BYTES as u64 + 1)
                    .read_to_end(&mut buf)
                    .map_err(|_| "Could not read the receipt file.")?;
                bytes = Some(buf);
            }
            text if bytes.is_none() && !text.starts_with("--") => {
                let receipt = text.split_once('#').map_or(text, |(_, fragment)| fragment);
                bytes = Some(from_fragment(receipt).unwrap_or_default());
            }
            _ => return Err(USAGE),
        }
    }
    let keys = match pin {
        Some(keys) => keys,
        None => serde_json::from_str(include_str!("../../../web/keys.json"))
            .map_err(|_| "Could not read the public keys.")?,
    };
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "Check this computer's clock.")?;
    Ok(inspect(&bytes.ok_or(USAGE)?, &keys, now.as_millis() as u64))
}

pub fn run() -> ! {
    match verify() {
        Ok(report) => {
            println!("{}", serde_json::json!(report));
            // A signed, consistent NOT PROVEN is a genuine record of a failed comparison.
            exit(i32::from(report.check.made_at.is_none()))
        }
        Err(error) => {
            eprintln!("{error}");
            exit(2)
        }
    }
}
