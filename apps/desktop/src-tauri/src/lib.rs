//! The native side of the Summonmade Workbench desktop app: the file commands that the web view
//! calls. The web view reads and writes files only through these commands, and only inside the
//! folder that the person opened: with the folder dialog, from the list of recent folders, or on
//! the command line. A path outside that folder gets an error.

use serde::Serialize;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

/// Folders that never hold design files of a project.
const SKIP_FOLDERS: &[&str] = &["node_modules", "dist", "build", "target", ".git", ".cache"];
/// The largest number of files that one folder listing returns.
const MAX_FILES: usize = 2000;
/// How deep the listing goes into subfolders.
const MAX_DEPTH: usize = 6;
/// How many folders the list of recent folders keeps.
const MAX_RECENT: usize = 6;
/// The file of the recent folders, in the config folder of the app.
const RECENT_FILE: &str = "recent-folders.json";

/// The open folder, as a canonical path, and the folders that the person opened before.
#[derive(Default)]
struct Folders {
    open: Mutex<Option<PathBuf>>,
    recent: Mutex<Vec<PathBuf>>,
}

#[derive(Serialize)]
struct DesignFile {
    path: String,
    rel: String,
    name: String,
    kind: &'static str,
    bytes: u64,
}

/// The kind of a design file by its name, or None for other files. The web view has the same list
/// for folders on a website (kindOf in src/host.ts).
fn kind_of(name: &str) -> Option<&'static str> {
    let lower = name.to_lowercase();
    if lower.ends_with(".board.json") || lower.ends_with(".circuit.json") {
        return Some("board");
    }
    let ext = Path::new(&lower).extension()?.to_str()?.to_string();
    match ext.as_str() {
        "stl" | "3mf" => Some("mesh"),
        "step" | "stp" => Some("step"),
        "dxf" => Some("dxf"),
        "zip" => Some("gerber"),
        "csv" => Some("bom"),
        "pdf" => Some("pdf"),
        "kicad_pcb" => Some("kicad-board"),
        "kicad_sch" => Some("kicad-schematic"),
        "md" => Some("guide"),
        _ => None,
    }
}

fn walk(root: &Path, dir: &Path, depth: usize, found: &mut Vec<DesignFile>) {
    if depth > MAX_DEPTH || found.len() >= MAX_FILES {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut entries: Vec<_> = entries.flatten().collect();
    entries.sort_by_key(|e| e.file_name());
    for entry in entries {
        if found.len() >= MAX_FILES {
            return;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        let path = entry.path();
        let Ok(meta) = entry.metadata() else { continue };
        if meta.is_dir() {
            if !name.starts_with('.') && !SKIP_FOLDERS.contains(&name.as_str()) {
                walk(root, &path, depth + 1, found);
            }
            continue;
        }
        if let Some(kind) = kind_of(&name) {
            let rel = path
                .strip_prefix(root)
                .unwrap_or(&path)
                .to_string_lossy()
                .replace('\\', "/");
            found.push(DesignFile {
                path: path.to_string_lossy().to_string(),
                rel,
                name,
                kind,
                bytes: meta.len(),
            });
        }
    }
}

/// A path as the web view shows the path: without the \\?\ prefix that Windows adds to canonical
/// paths.
fn plain(path: &Path) -> String {
    let text = path.to_string_lossy().into_owned();
    if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
        return format!(r"\\{rest}");
    }
    text.strip_prefix(r"\\?\")
        .map(str::to_owned)
        .unwrap_or(text)
}

/// The canonical form of a path that can be new: the nearest folder that exists, made canonical,
/// with the rest of the path after the folder. Paths with ".." parts are refused.
fn canonical(path: &Path) -> Result<PathBuf, String> {
    if !path.is_absolute() || path.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err(format!("{} is not a plain absolute path.", path.display()));
    }
    let mut base = path.to_path_buf();
    let mut rest = Vec::new();
    while !base.exists() {
        let name = base
            .file_name()
            .ok_or_else(|| format!("{} has no folder that exists.", path.display()))?
            .to_owned();
        rest.push(name);
        if !base.pop() {
            return Err(format!("{} has no folder that exists.", path.display()));
        }
    }
    let mut full = fs::canonicalize(&base).map_err(|e| format!("{}: {e}", base.display()))?;
    for name in rest.iter().rev() {
        full.push(name);
    }
    Ok(full)
}

/// The path, when the path is inside the open folder; else an error.
fn inside(folders: &Folders, path: &str) -> Result<PathBuf, String> {
    let root = folders
        .open
        .lock()
        .map_err(|e| e.to_string())?
        .clone()
        .ok_or("Open a folder first.")?;
    let full = canonical(Path::new(path))?;
    if full.starts_with(&root) {
        Ok(full)
    } else {
        Err(format!("{path} is outside the open folder."))
    }
}

fn recent_path(app: &AppHandle) -> Option<PathBuf> {
    Some(app.path().app_config_dir().ok()?.join(RECENT_FILE))
}

/// Makes a folder the open folder and puts the folder first in the list of recent folders.
fn use_folder(app: &AppHandle, folders: &Folders, folder: PathBuf) -> Result<String, String> {
    let shown = plain(&folder);
    *folders.open.lock().map_err(|e| e.to_string())? = Some(folder.clone());
    let mut recent = folders.recent.lock().map_err(|e| e.to_string())?;
    recent.retain(|f| f != &folder);
    recent.insert(0, folder);
    recent.truncate(MAX_RECENT);
    if let Some(file) = recent_path(app) {
        let list: Vec<String> = recent
            .iter()
            .map(|f| f.to_string_lossy().into_owned())
            .collect();
        // The list is a convenience: the app works when the file cannot be written.
        let _ = file.parent().map(fs::create_dir_all);
        let _ = serde_json::to_string(&list).map(|text| fs::write(file, text));
    }
    Ok(shown)
}

/// Asks for a folder with the folder dialog of the system and opens the folder; None when the
/// person closes the dialog.
#[tauri::command]
async fn pick_folder(
    app: AppHandle,
    folders: State<'_, Folders>,
) -> Result<Option<String>, String> {
    let Some(chosen) = app
        .dialog()
        .file()
        .set_title("Open a folder with design files")
        .blocking_pick_folder()
    else {
        return Ok(None);
    };
    let path = chosen.into_path().map_err(|e| e.to_string())?;
    let folder = fs::canonicalize(&path).map_err(|e| format!("{}: {e}", path.display()))?;
    use_folder(&app, &folders, folder).map(Some)
}

/// Opens a folder from the list of recent folders. Other folders need the folder dialog.
#[tauri::command]
fn open_recent(
    app: AppHandle,
    folders: State<'_, Folders>,
    folder: String,
) -> Result<String, String> {
    let full = fs::canonicalize(&folder).map_err(|e| format!("{folder}: {e}"))?;
    let known = folders
        .recent
        .lock()
        .map_err(|e| e.to_string())?
        .contains(&full);
    if !known {
        return Err(format!(
            "{folder} is not in the list of recent folders. Open the folder with Open folder."
        ));
    }
    use_folder(&app, &folders, full)
}

/// The recent folders that still exist, the newest first.
#[tauri::command]
fn recent_folders(folders: State<'_, Folders>) -> Vec<String> {
    folders
        .recent
        .lock()
        .map(|list| {
            list.iter()
                .filter(|f| f.is_dir())
                .map(|f| plain(f))
                .collect()
        })
        .unwrap_or_default()
}

/// The folder named on the command line (`summonmade-workbench <folder>`), opened, or None when
/// the first argument is not a folder.
#[tauri::command]
fn start_folder(app: AppHandle, folders: State<'_, Folders>) -> Option<String> {
    let arg = std::env::args().nth(1)?;
    let path = Path::new(&arg);
    if !path.is_dir() {
        return None;
    }
    let full = fs::canonicalize(path).ok()?;
    use_folder(&app, &folders, full).ok()
}

/// The design files in a folder of the open folder and the subfolders.
#[tauri::command]
fn list_design_files(
    folders: State<'_, Folders>,
    folder: String,
) -> Result<Vec<DesignFile>, String> {
    let root = inside(&folders, &folder)?;
    if !root.is_dir() {
        return Err(format!("{folder} is not a folder."));
    }
    let shown = PathBuf::from(plain(&root));
    let mut found = Vec::new();
    walk(&shown, &shown, 0, &mut found);
    Ok(found)
}

/// The bytes of a file, sent to the web view as binary data.
#[tauri::command]
fn read_file(folders: State<'_, Folders>, path: String) -> Result<tauri::ipc::Response, String> {
    let full = inside(&folders, &path)?;
    fs::read(full)
        .map(tauri::ipc::Response::new)
        .map_err(|e| format!("{path}: {e}"))
}

#[tauri::command]
fn read_text(folders: State<'_, Folders>, path: String) -> Result<String, String> {
    let full = inside(&folders, &path)?;
    fs::read_to_string(full).map_err(|e| format!("{path}: {e}"))
}

/// The text of a file, or None when the file does not exist.
#[tauri::command]
fn read_text_if_exists(
    folders: State<'_, Folders>,
    path: String,
) -> Result<Option<String>, String> {
    let full = inside(&folders, &path)?;
    if !full.is_file() {
        return Ok(None);
    }
    fs::read_to_string(full)
        .map(Some)
        .map_err(|e| format!("{path}: {e}"))
}

fn ensure_parent(path: &Path) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("{}: {e}", parent.display()))?;
    }
    Ok(())
}

#[tauri::command]
fn write_text(folders: State<'_, Folders>, path: String, text: String) -> Result<(), String> {
    let full = inside(&folders, &path)?;
    ensure_parent(&full)?;
    fs::write(full, text).map_err(|e| format!("{path}: {e}"))
}

#[tauri::command]
fn write_bytes(folders: State<'_, Folders>, path: String, data: Vec<u8>) -> Result<(), String> {
    let full = inside(&folders, &path)?;
    ensure_parent(&full)?;
    fs::write(full, data).map_err(|e| format!("{path}: {e}"))
}

/// The recent folders from the config folder of the app, the newest first.
fn load_recent(app: &AppHandle) -> Vec<PathBuf> {
    let Some(text) = recent_path(app).and_then(|file| fs::read_to_string(file).ok()) else {
        return Vec::new();
    };
    let list: Vec<String> = serde_json::from_str(&text).unwrap_or_default();
    list.into_iter()
        .map(PathBuf::from)
        .take(MAX_RECENT)
        .collect()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        // The window has no native title bar on Windows and Linux. On Windows 11, a native hit-test
        // area over the maximize button of the app's own title bar opens the snap layouts flyout;
        // on other systems the plugin does nothing.
        .plugin(
            tauri_plugin_snap_layout::init()
                .button_id("window-maximize")
                .build(),
        )
        .manage(Folders::default())
        .setup(|app| {
            let recent = load_recent(app.handle());
            if let Ok(mut list) = app.state::<Folders>().recent.lock() {
                *list = recent;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            pick_folder,
            open_recent,
            recent_folders,
            start_folder,
            list_design_files,
            read_file,
            read_text,
            read_text_if_exists,
            write_text,
            write_bytes
        ])
        .run(tauri::generate_context!())
        .expect("the Summonmade Workbench could not start");
}

#[cfg(test)]
mod tests {
    use super::{canonical, inside, kind_of, Folders};
    use std::fs;

    #[test]
    fn kinds_by_name() {
        assert_eq!(kind_of("case.STL"), Some("mesh"));
        assert_eq!(kind_of("frame.step"), Some("step"));
        assert_eq!(kind_of("led.board.json"), Some("board"));
        assert_eq!(kind_of("main.kicad_pcb"), Some("kicad-board"));
        assert_eq!(kind_of("gerbers.zip"), Some("gerber"));
        assert_eq!(kind_of("Assembly.md"), Some("guide"));
        assert_eq!(kind_of("package.json"), None);
        assert_eq!(kind_of("README"), None);
    }

    #[test]
    fn paths_stay_in_the_open_folder() {
        let base = std::env::temp_dir().join(format!("summonmade-folders-{}", std::process::id()));
        let project = base.join("project");
        fs::create_dir_all(project.join("boards")).unwrap();
        fs::create_dir_all(base.join("other")).unwrap();
        let folders = Folders::default();
        let text = |p: &std::path::Path| p.to_string_lossy().into_owned();
        assert!(
            inside(&folders, &text(&project)).is_err(),
            "no folder is open yet"
        );
        *folders.open.lock().unwrap() = Some(fs::canonicalize(&project).unwrap());
        assert!(inside(&folders, &text(&project.join("boards"))).is_ok());
        assert!(
            inside(&folders, &text(&project.join("new/led-files/a.gbr"))).is_ok(),
            "new files inside"
        );
        assert!(inside(&folders, &text(&base.join("other"))).is_err());
        assert!(
            inside(&folders, &text(&project.join("../other/x.txt"))).is_err(),
            "no .. parts"
        );
        assert!(inside(&folders, "boards/a.json").is_err(), "relative paths");
        assert!(canonical(&project.join("missing/deeper/file.txt"))
            .unwrap()
            .ends_with("missing/deeper/file.txt"));
        fs::remove_dir_all(&base).unwrap();
    }
}
