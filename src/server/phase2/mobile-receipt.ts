import "server-only";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { createWorker, OEM } from "tesseract.js";
import sharp from "sharp";

type Location = { left: number; top: number; right: number; bottom: number };
type ReceiptLine = { text: string; box?: Location };

function rankedAmounts(lines: ReceiptLine[]) {
  const amounts = new Map<number, { score: number; box?: Location }>();
  for (const [index, raw] of lines.entries()) {
    const line = raw.text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toUpperCase();
    if (/SOUS.?TOTAL|TVA|ECONOMIE|REMISE|RENDU/u.test(line)) continue;
    const score = /NET A PAYER|MONTANT PAYE|TOTAL\s*TTC|TOTAL\s*EUR/u.test(line) ? 3 : /\bTOTAL\b|\bA PAYER\b/u.test(line) ? 2 : 0;
    if (!score) continue;
    const containsAmount = /\d[,.]\d{2}/u.test(line);
    const merged = containsAmount ? line : line + " " + (lines[index + 1]?.text ?? "");
    const box = containsAmount ? raw.box : lines[index + 1]?.box;
    for (const found of merged.matchAll(/\b(\d{1,5})[,.](\d{2})(?!\d)/gu)) {
      const value = Number(found[1]) * 100 + Number(found[2]);
      const previous = amounts.get(value);
      if (value > 0 && (!previous || score > previous.score)) amounts.set(value, { score, box });
    }
  }
  return [...amounts.entries()].sort((a, b) => b[1].score - a[1].score).slice(0, 3)
    .map(([amount, { box }]) => ({ amount, box }));
}

export function receiptAmounts(text: string) {
  return rankedAmounts(text.split(/\r?\n/u).map(line => ({ text: line }))).map(row => row.amount);
}

let active = false;
export async function inspectMobileReceipt(photo: Buffer) {
  if (active) return null;
  active = true;
  let worker: Awaited<ReturnType<typeof createWorker>> | undefined;
  try {
    const { data: image, info } = await sharp(photo, { limitInputPixels: 3_000_000 }).rotate()
      .resize({ width: 1300, withoutEnlargement: true }).greyscale().normalize().png().toBuffer({ resolveWithObject: true });
    const require = createRequire(resolve("package.json"));
    const langPath = join(dirname(require.resolve("@tesseract.js-data/fra")), "4.0.0");
    worker = await createWorker("fra", OEM.LSTM_ONLY, { langPath, cacheMethod: "none" });
    const result = await worker.recognize(image, {}, { blocks: true, text: true });
    const lines = (result.data.blocks ?? []).flatMap(block => block.paragraphs.flatMap(paragraph => paragraph.lines));
    const ranked = rankedAmounts(lines.map(({ text, bbox }) => ({
      text,
      box: { left: bbox.x0 / info.width, top: bbox.y0 / info.height, right: bbox.x1 / info.width, bottom: bbox.y1 / info.height },
    })));
    const amounts = receiptAmounts(result.data.text);
    return {
      amounts,
      locations: ranked.flatMap(row => row.box && amounts.includes(row.amount) ? [{ amount: row.amount, ...row.box }] : []),
    };
  } finally {
    active = false;
    await worker?.terminate();
  }
}

export async function readMobileReceipt(photo: Buffer) {
  return (await inspectMobileReceipt(photo))?.amounts ?? null;
}
