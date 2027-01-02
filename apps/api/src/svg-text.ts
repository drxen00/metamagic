import sharp from "sharp";

export function escapeXml(s: string): string {
  // Control characters can't be in XML at all, and one would stop the whole picture from being drawn.
  return s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, "").replace(/[<>&'"]/g, (c) =>
    c === "<" ? "&lt;" : c === ">" ? "&gt;" : c === "&" ? "&amp;" : c === "'" ? "&apos;" : "&quot;",
  );
}

/** A font from assets/fonts, with what a computer without it would have. */
export interface Face {
  family: "Inter" | "Montserrat" | "Figtree";
  weight: number;
  /** Letter spacing as a fraction of the size. */
  spacing?: number;
}

export function fontAttributes(face: Face, size: number): string {
  return (
    `font-family="${face.family}, DejaVu Sans, Helvetica, Arial, sans-serif" font-weight="${face.weight}" ` +
    `font-size="${size}" letter-spacing="${((face.spacing ?? 0) * size).toFixed(2)}"`
  );
}

const measured = new Map<string, Promise<{ width: number; left: number }>>();

/** Drawn at this size, then scaled: the outlines don't change with size. */
const MEASURE_AT = 100;

/** How wide a text is drawn, and where its ink starts, per 1px of font size. */
export function measureText(text: string, face: Face): Promise<{ width: number; left: number }> {
  const key = JSON.stringify([text, face]);
  let found = measured.get(key);
  if (!found) {
    const canvas = Math.ceil((text.length + 2) * MEASURE_AT * (1.3 + (face.spacing ?? 0)));
    found = sharp(
      Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${canvas}" height="${MEASURE_AT * 2}">` +
          `<text x="${MEASURE_AT}" y="${MEASURE_AT * 1.4}" ${fontAttributes(face, MEASURE_AT)} fill="#fff">` +
          `${escapeXml(text)}</text></svg>`,
      ),
    )
      .trim({ background: { r: 0, g: 0, b: 0, alpha: 0 }, threshold: 1 })
      .toBuffer({ resolveWithObject: true })
      .then(({ info }) => ({
        width: info.width / MEASURE_AT,
        left: (-(info.trimOffsetLeft ?? 0) - MEASURE_AT) / MEASURE_AT,
      }));
    // Custom texts and titles are few, scores are fewer: this only guards against a runaway.
    if (measured.size > 5000) measured.clear();
    measured.set(key, found);
  }
  return found;
}
