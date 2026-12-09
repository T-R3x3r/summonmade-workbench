import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { setEditorAssets } from "@summonmade/pcb/editor/view/assets";
import { App } from "./App";
import { applyTheme } from "./chrome";
import { webHost } from "./web";
import "./app.css";

/**
 * The Workbench on a web page, with a read-only folder that the same website serves. The root
 * element names the folder: <div id="root" data-folder="/examples/product/"></div>. The checks, the
 * PCB editor and the views run in the page, as in the desktop app.
 */
const root = document.getElementById("root")!;

setEditorAssets({ fontUrl: "https://summonmade.com/fonts/summonmade-sans-regular.woff2", fontFamily: "Summonmade Sans" });

applyTheme();

createRoot(root).render(
  <StrictMode>
    <App host={webHost(root.dataset.folder ?? "./")} />
  </StrictMode>,
);
