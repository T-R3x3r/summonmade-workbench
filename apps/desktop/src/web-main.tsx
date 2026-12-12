import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { setEditorAssets } from "@summonmade/pcb/editor/view/assets";
import { App } from "./App";
import { applyTheme } from "./chrome";
import { webHost } from "./web";
import "./app.css";

const root = document.getElementById("root")!;
const folder = new URL(root.dataset.folder ?? "./", location.href);
if (folder.origin !== location.origin || folder.pathname.startsWith("//")) throw new Error("Choose a folder on this website.");

setEditorAssets({ fontUrl: "https://summonmade.com/fonts/summonmade-sans-regular.woff2", fontFamily: "Summonmade Sans" });

applyTheme();

createRoot(root).render(
  <StrictMode>
    <App host={webHost(folder.pathname)} />
  </StrictMode>,
);
