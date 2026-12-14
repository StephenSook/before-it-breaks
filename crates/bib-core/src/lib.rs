//! Exact text, hashes, verdict and receipt. No network, no clock, no files.

pub mod canonical;
pub mod receipt;
pub mod types;
pub mod verdict;

pub use canonical::{canonical, first_difference};
pub use verdict::verdict;

/// Version of the engine, the same in every place that loads it.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
