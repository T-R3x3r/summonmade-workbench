/**
 * The Summonmade PCB editor as a React component, with the store and the panel type for host panels.
 * Import from here in pages; import the core from "@summonmade/pcb/editor" in servers and workers.
 */
export { PcbEditor, type PcbEditorApi, type PcbEditorProps } from "./view/PcbEditor";
export { setEditorAssets, type EditorAssets } from "./view/assets";
export type { ExtraPanel } from "./view/panels";
export type { EditInfo, UiState, View } from "./view/store";
