use serde::Serialize;
use std::fs;
use std::io::{ErrorKind, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

const SKIP_FOLDERS: &[&str] = &["node_modules", "dist", "build", "target", ".git", ".cache"];
const MAX_FILES: usize = 2000;
const MAX_DEPTH: usize = 6;
const MAX_RECENT: usize = 6;
const RECENT_FILE: &str = "recent-folders.json";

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

/// The web view has the same list for folders on a website: kindOf in src/host.ts.
fn kind_of(name: &str) -> Option<&'static str> {
    let lower = name.to_lowercase();
    if lower.ends_with(".board.json") || lower.ends_with(".circuit.json") {
        return Some("board");
    }
    match Path::new(&lower).extension()?.to_str()? {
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
        if !meta.is_file() {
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

/// Without the \\?\ prefix that Windows adds to canonical paths.
fn plain(path: &Path) -> String {
    let text = path.to_string_lossy().into_owned();
    if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
        return format!(r"\\{rest}");
    }
    text.strip_prefix(r"\\?\")
        .map(str::to_owned)
        .unwrap_or(text)
}

/// The canonical form of a path that can be new: the nearest entry that exists, made canonical,
/// with the rest of the path after it. A link that points nowhere counts as existing, so
/// canonicalize refuses it instead of a write through the link to a place outside the folder.
fn canonical(path: &Path) -> Result<PathBuf, String> {
    if !path.is_absolute() || path.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err(format!("{} is not a plain absolute path.", path.display()));
    }
    let mut base = path.to_path_buf();
    let mut rest = Vec::new();
    while let Err(error) = fs::symlink_metadata(&base) {
        if error.kind() != ErrorKind::NotFound {
            return Err(format!("{}: {error}", base.display()));
        }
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

fn inside(folders: &Folders, path: &str) -> Result<PathBuf, String> {
    let root = folders
        .open
        .lock()
        .map_err(|e| e.to_string())?
        .clone()
        .ok_or("Open a folder first.")?;
    if !Path::new(path).starts_with(plain(&root)) {
        return Err(format!("{path} is outside the open folder."));
    }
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
        // The app works without the list, so a failed write is no error.
        let _ = file.parent().map(fs::create_dir_all);
        let _ = serde_json::to_string(&list).map(|text| fs::write(file, text));
    }
    Ok(shown)
}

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

#[tauri::command]
fn open_recent(
    app: AppHandle,
    folders: State<'_, Folders>,
    folder: String,
) -> Result<String, String> {
    let known = folders
        .recent
        .lock()
        .map_err(|e| e.to_string())?
        .iter()
        .find(|path| plain(path) == folder)
        .cloned();
    let Some(full) =
        known.filter(|path| path.is_dir() && fs::canonicalize(path).as_ref().ok() == Some(path))
    else {
        return Err(format!(
            "{folder} is not in the list of recent folders. Open the folder with Open folder."
        ));
    };
    use_folder(&app, &folders, full)
}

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

#[tauri::command]
fn reveal(folders: State<'_, Folders>, path: String) -> Result<(), String> {
    tauri_plugin_opener::reveal_item_in_dir(inside(&folders, &path)?).map_err(|e| e.to_string())
}

#[derive(serde::Deserialize)]
#[serde(untagged)]
enum FileData {
    Text(String),
    Bytes(Vec<u8>),
}

#[tauri::command]
fn write_file(folders: State<'_, Folders>, path: String, data: FileData) -> Result<(), String> {
    let full = inside(&folders, &path)?;
    if full.is_dir() {
        return Err("Choose a file inside the open folder.".into());
    }
    let parent = full
        .parent()
        .ok_or("Choose a file inside the open folder.")?;
    fs::create_dir_all(parent).map_err(|e| format!("{}: {e}", parent.display()))?;
    // Replacing the directory entry leaves any hard links outside the folder untouched.
    let mut file = tempfile::NamedTempFile::new_in(parent).map_err(|e| format!("{path}: {e}"))?;
    let bytes = match data {
        FileData::Text(text) => text.into_bytes(),
        FileData::Bytes(bytes) => bytes,
    };
    file.write_all(&bytes).map_err(|e| format!("{path}: {e}"))?;
    file.persist(full).map_err(|e| format!("{path}: {e}"))?;
    Ok(())
}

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
        // On Windows 11, a native area over the maximize button of the app's own title bar opens
        // the snap layouts flyout; on other systems the plugin does nothing.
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
            reveal,
            write_file
        ])
        .run(tauri::generate_context!())
        .expect("the Summonmade Workbench could not start");
}
