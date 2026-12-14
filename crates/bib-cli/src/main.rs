//! `bib`: the engine on a command line.

mod verify;

fn main() {
    if let Some("verify") = std::env::args().nth(1).as_deref() {
        verify::run();
    }
    println!("bib {}", bib_core::VERSION);
}
