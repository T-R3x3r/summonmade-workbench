import { extname } from "node:path";

const MEDIA_TYPES: Record<string, string> = {
  ".obj": "model/obj",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gtp": "text/plain",
  ".gbp": "text/plain",
  ".hex": "text/plain",
  ".stl": "model/stl",
  ".3mf": "model/3mf",
  ".step": "model/step",
  ".stp": "model/step",
  ".dwg": "image/vnd.dwg",
  ".dxf": "image/vnd.dxf",
  ".rar": "application/vnd.rar",
  ".zip": "application/zip",
  ".tsv": "text/tab-separated-values",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".csv": "text/csv",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".md": "text/markdown",
  ".json": "application/json",
};

export const mediaType = (name: string) => MEDIA_TYPES[extname(name).toLowerCase()] ?? "application/octet-stream";
