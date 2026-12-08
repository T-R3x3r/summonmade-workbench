# Summonmade Workbench desktop app

The Workbench for Windows, macOS and Linux, built with [Tauri 2](https://tauri.app). Open a folder; the app lists every design file in the folder and checks the files against the standard factory profile. Boards open in the PCB editor with live rule checks, and **Export files** writes the Gerber zip, BOM, pick-and-place and KiCad files next to the board.

![The desktop app](../../docs/images/desktop.png)

## Install

Download the installer for your system from the [releases page](https://github.com/T-R3x3r/summonmade-workbench/releases/latest). The [README of the repository](../../README.md#install) explains the first start of the unsigned builds.

A folder as the first argument opens at once, for example from a script or a file manager:

```sh
summonmade-workbench path/to/my-project
```

## Develop

You need Node.js 20 or newer, Rust 1.90 or newer and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) of your system.

```sh
npm ci                  # at the root of the repository
npm run desktop         # the app in development mode, with hot reload of the front end
npm run tauri --workspace summonmade-desktop -- build   # the installers in src-tauri/target/release/bundle
```

| Folder | What lives there |
| --- | --- |
| `src` | The React front end: the file list, the check results, the PCB editor and the factory rules. |
| `src-tauri` | The Rust side: the window and the commands that read and write files in the open folder. |

The front end has no other access to the disk than the commands in `src-tauri/src/lib.rs`, and the commands refuse paths outside the open folder. The folder dialog opens from the Rust side, so a script in the web view cannot choose a folder itself. The content security policy of the app allows requests only to summonmade.com, for the Summonmade Sans font; **Order** opens summonmade.com in the browser.
