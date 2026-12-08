import { extname } from "node:path";

/** The media type of a design file, by the file extension, for uploads. */
const MEDIA_TYPES: Record<string, string> = {
  ".stl": "model/stl",
  ".3mf": "model/3mf",
  ".step": "model/step",
  ".stp": "model/step",
  ".dxf": "image/vnd.dxf",
  ".zip": "application/zip",
  ".csv": "text/csv",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".md": "text/markdown",
  ".json": "application/json",
};

export const mediaType = (name: string) => MEDIA_TYPES[extname(name).toLowerCase()] ?? "application/octet-stream";
