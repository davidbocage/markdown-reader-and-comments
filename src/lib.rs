use zed_extension_api::{self as zed, LanguageServerId, Result};

// Embedded so the prototype installs from a single folder. A published
// version has to download the server instead (Zed's publishing rules).
const SERVER: &str = include_str!("../dist/server.js");
const MERMAID: &str = include_str!("../dist/mermaid.min.js");

struct MarkdownComments;

impl zed::Extension for MarkdownComments {
    fn new() -> Self {
        Self
    }

    fn language_server_command(
        &mut self,
        _id: &LanguageServerId,
        _worktree: &zed::Worktree,
    ) -> Result<zed::Command> {
        std::fs::write("server.js", SERVER).map_err(|e| e.to_string())?;
        std::fs::write("mermaid.min.js", MERMAID).map_err(|e| e.to_string())?;
        let script = std::env::current_dir()
            .map_err(|e| e.to_string())?
            .join("server.js");
        Ok(zed::Command {
            command: zed::node_binary_path()?,
            args: vec![script.to_string_lossy().into_owned(), "lsp".into()],
            env: vec![],
        })
    }
}

zed::register_extension!(MarkdownComments);
