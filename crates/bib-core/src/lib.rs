//! Exact text, hashes, verdict and receipt. No network, no clock, no files.

pub mod types;

/// Version of the engine, the same in every place that loads it.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
