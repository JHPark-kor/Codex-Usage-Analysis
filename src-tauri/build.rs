fn main() {
    println!("cargo:rerun-if-changed=../dist");
    #[cfg(feature = "desktop")]
    {
        // GNU windres needs an icon path it can represent in its code page.
        let base = std::env::var_os("DASHBOARD_RESOURCE_DIR")
            .unwrap_or_else(|| std::env::var_os("OUT_DIR").unwrap());
        let icon =
            std::path::PathBuf::from(base).join(format!("codex-usage-{}.ico", std::process::id()));
        println!("cargo:rerun-if-changed=icons/icon.ico");
        let mut dst = std::fs::File::create_new(&icon).unwrap();
        std::io::copy(
            &mut std::fs::File::open("icons/icon.ico").unwrap(),
            &mut dst,
        )
        .unwrap();
        drop(dst);
        let attr = tauri_build::WindowsAttributes::new().window_icon_path(&icon);
        let result =
            tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(attr));
        let _ = std::fs::remove_file(&icon);
        result.unwrap();
    }
}
