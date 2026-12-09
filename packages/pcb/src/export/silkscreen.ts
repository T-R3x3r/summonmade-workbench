/**
 * Silkscreen strokes at the minimum width of a factory. The tscircuit footprints draw silkscreen
 * lines of 0.1 to 0.12 mm, and the Gerber writer draws silkscreen text with a stroke of 0.09 times
 * the text height; most factories print no line under 0.15 mm.
 */
import type { CircuitJson, El } from "../model/types";

/** The silkscreen elements that the Gerber writer draws with a stroke of their stroke_width. */
const silkStrokes = new Set(["pcb_silkscreen_path", "pcb_silkscreen_line", "pcb_silkscreen_rect", "pcb_silkscreen_circle", "pcb_silkscreen_oval", "pcb_silkscreen_pill"]);
/** The stroke of a silkscreen shape without stroke_width in the Gerber writer. */
const gerberSilkStroke = 0.1;

/**
 * The board with every silkscreen stroke at least `minWidth` wide: the lines of the footprints, the
 * paths and the outlines of shapes that are thinner get the minimum width. A stroke of width 0 and a
 * shape without an outline draw no line, so they stay as they are.
 */
export function widenSilkscreen(cj: CircuitJson, minWidth: number): CircuitJson {
  return (cj as El[]).map((e) => {
    if (!silkStrokes.has(e.type) || e.has_stroke === false) return e;
    const width = typeof e.stroke_width === "number" ? e.stroke_width : e.type === "pcb_silkscreen_path" ? 0 : gerberSilkStroke;
    return width > 0 && width < minWidth - 1e-9 ? { ...e, stroke_width: minWidth } : e;
  }) as CircuitJson;
}

/**
 * The Gerber files with every round aperture of the silkscreen layers at least `minWidth` wide.
 * The Gerber writer draws silkscreen text with a stroke of 0.09 times the text height, so text
 * under 1.7 mm gets strokes below a minimum of 0.15 mm; the wider aperture keeps the text at its
 * size. Apertures of filled regions take no part in the drawing, so their size does not matter.
 */
export function widenSilkscreenApertures(files: Record<string, string>, minWidth: number): Record<string, string> {
  const wide = minWidth.toFixed(6);
  return Object.fromEntries(
    Object.entries(files).map(([name, content]) => [
      name,
      /silkscreen/i.test(name) ? content.replace(/^%ADD(\d+)C,([0-9.]+)([X*])/gm, (line, code: string, size: string, rest: string) => (Number(size) < minWidth - 1e-9 ? `%ADD${code}C,${wide}${rest}` : line)) : content,
    ]),
  );
}
