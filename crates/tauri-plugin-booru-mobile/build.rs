const COMMANDS: &[&str] = &[
    "open_login_sheet",
    "read_rule34_cookies",
    "clear_rule34_session",
    "run_session_worker",
    "save_media_to_gallery",
    "share_file",
    "set_immersive_mode",
    "set_volume_key_paging",
    "set_back_interceptor",
    "exit_app",
];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .ios_path("ios")
        .build();

    let target_os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    let mobile = target_os == "ios" || target_os == "android";
    alias("desktop", !mobile);
    alias("mobile", mobile);
}

fn alias(name: &str, active: bool) {
    println!("cargo:rustc-check-cfg=cfg({name})");
    if active {
        println!("cargo:rustc-cfg={name}");
    }
}
