interface EditorAssets {
  /** A WOFF2 font for the silkscreen text of the 3D view. */
  fontUrl?: string;
  fontFamily?: string;
  modelUrl?: (file: string) => string | undefined;
}

let assets: EditorAssets = {};

export function setEditorAssets(next: EditorAssets) {
  assets = { ...assets, ...next };
}

export const editorAssets = (): EditorAssets => assets;
