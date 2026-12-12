import { extname } from "node:path";

const MEDIA_TYPES: Record<string, string> = {
  ".stl": "model/stl",
  ".3mf": "model/3mf",
  ".step": "model/step",
  ".stp": "model/step",
  ".dxf": "image/vnd.dxf",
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
