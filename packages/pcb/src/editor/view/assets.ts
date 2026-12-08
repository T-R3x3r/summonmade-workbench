/**
 * Files that the 3D view of the editor loads: the font of the silkscreen text and the 3D models of
 * the parts. A host sets them once with `setEditorAssets`, before the first editor opens. Without a
 * font the view writes silkscreen text in the browser's sans-serif font; a part without a model gets
 * a box over its pads.
 */
export interface EditorAssets {
  /** The address of a WOFF2 font for silkscreen text in the 3D view. */
  fontUrl?: string;
  /** The family name of that font in the SVG of the board sides. */
  fontFamily?: string;
  /** The address of the VRML model for the file name of a KiCad 3D model, or undefined. */
  modelUrl?: (file: string) => string | undefined;
}

let assets: EditorAssets = {};

/** Sets the font and the 3D models of the editor; later calls replace the given fields. */
export function setEditorAssets(next: EditorAssets) {
  assets = { ...assets, ...next };
}

export const editorAssets = (): EditorAssets => assets;
