#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.len() >= 4 && args[1] == "--mcp-bridge" {
        if let Ok(port) = args[2].parse::<u16>() {
            axonweft_lib::mcp_bridge::run_stdio_mcp_bridge(port, args[3].clone());
            return;
        }
    }
    axonweft_lib::run();
}
