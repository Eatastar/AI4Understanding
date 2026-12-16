use std::{env, process::Command};

fn pkg(option: &str) -> String {
    let run = Command::new("pkg-config")
        .args([option, "webkit2gtk-4.1", "libsecret-1", "sdl3"])
        .output()
        .expect("pkg-config is required");
    assert!(
        run.status.success(),
        "{}",
        String::from_utf8_lossy(&run.stderr)
    );
    String::from_utf8(run.stdout).unwrap()
}

fn main() {
    println!("cargo:rerun-if-changed=src/ui.h");
    match env::var("CARGO_CFG_TARGET_OS").unwrap().as_str() {
        "macos" => {
            println!("cargo:rerun-if-changed=src/mac.m");
            cc::Build::new()
                .file("src/mac.m")
                .flag("-fobjc-arc")
                .flag("-fblocks")
                .compile("ui");
            for name in ["Cocoa", "WebKit", "Security"] {
                println!("cargo:rustc-link-lib=framework={name}");
            }
        }
        "linux" => {
            println!("cargo:rerun-if-changed=src/gtk.c");
            println!("cargo:rerun-if-changed=src/gtk_pad.h");
            cc::Build::new()
                .file("src/gtk.c")
                .flags(pkg("--cflags").split_whitespace())
                .compile("ui");
            for name in pkg("--libs-only-l").split_whitespace() {
                println!("cargo:rustc-link-lib={}", name.trim_start_matches("-l"));
            }
        }
        _ => {}
    }
}
