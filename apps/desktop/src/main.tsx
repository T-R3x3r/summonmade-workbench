import { isTauri } from "@tauri-apps/api/core";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { setEditorAssets } from "@summonmade/pcb/editor/view/assets";
import { App } from "./App";
import { applyTheme } from "./chrome";
import { desktopHost } from "./native";
import "./app.css";

// The silkscreen text of the 3D view uses the public font file of summonmade.com; without the
// network, the 3D view draws the text in the system font.
setEditorAssets({ fontUrl: "https://summonmade.com/fonts/summonmade-sans-regular.woff2", fontFamily: "Summonmade Sans" });

applyTheme();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {isTauri() ? (
      <App host={desktopHost} />
    ) : (
      <main className="empty">
        <h1>Summonmade Workbench.</h1>
        <p>This page runs inside the desktop app. Start the app with npm run desktop.</p>
      </main>
    )}
  </StrictMode>,
);
