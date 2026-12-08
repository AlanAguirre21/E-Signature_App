// Anchor tag detection with pdfjs-dist (spec §14).
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

export const TAG_REGEX = /\{\{firma:(@?[a-z0-9_]{2,40})(?:#([1-9]))?(?:;w=(\d{2,3}))?(?:;h=(\d{2,3}))?\}\}/g;
export const RESERVED_ROLES = ['@owner', '@manager'];

export const DEFAULT_BOX = { w: 180, h: 60 };
export const BOX_LIMITS = { minW: 120, minH: 40, maxW: 300, maxH: 100 };
const PAGE_MARGIN = 10;
const LINE_TOLERANCE = 2;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Normalized anchor key: {{firma:role}} or {{firma:role#n}} (size options are not part of the key). */
export const anchorKey = (roleKey, index) => `{{firma:${roleKey}${index ? `#${index}` : ''}}}`;
export const manualAnchorKey = (roleKey, index) => `{{manual:${roleKey}#${index}}}`;

/** Parse all tags in one line of text. Returns [{ start, end, roleKey, index, w, h, key }]. */
export function parseTags(text) {
  const out = [];
  for (const m of text.matchAll(TAG_REGEX)) {
    const [, roleKey, idx, w, h] = m;
    out.push({
      start: m.index,
      end: m.index + m[0].length,
      roleKey,
      index: idx ? Number(idx) : null,
      w: clamp(w ? Number(w) : DEFAULT_BOX.w, BOX_LIMITS.minW, BOX_LIMITS.maxW),
      h: clamp(h ? Number(h) : DEFAULT_BOX.h, BOX_LIMITS.minH, BOX_LIMITS.maxH),
      key: anchorKey(roleKey, idx ? Number(idx) : null),
    });
  }
  return out;
}

/**
 * Group pdf.js text items into lines (same baseline within ±2 pt), sorted by x.
 * Items: { str, transform:[a,b,c,d,e,f], width, height }.
 */
export function groupLines(items) {
  const usable = items.filter((it) => typeof it.str === 'string' && it.str.length > 0);
  usable.sort((a, b) => b.transform[5] - a.transform[5] || a.transform[4] - b.transform[4]);
  const lines = [];
  for (const it of usable) {
    const y = it.transform[5];
    let line = lines.find((l) => Math.abs(l.y - y) <= LINE_TOLERANCE);
    if (!line) {
      line = { y, items: [] };
      lines.push(line);
    }
    line.items.push(it);
  }
  for (const l of lines) l.items.sort((a, b) => a.transform[4] - b.transform[4]);
  return lines;
}

/** Text of a line plus a map from char offset → { item, charIndex }. */
function lineText(line) {
  let text = '';
  const map = [];
  for (const item of line.items) {
    for (let i = 0; i < item.str.length; i++) map.push({ item, charIndex: i });
    text += item.str;
  }
  return { text, map };
}

// Helvetica advance widths (AFM, 1/1000 em) for ASCII 32–126. pdf.js reports one width per text
// run, not per glyph, so a tag's position inside a run is estimated by distributing the run width
// over its characters in proportion to these widths (Arial is metric-compatible with Helvetica).
const HELVETICA_WIDTHS = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278,
  278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722,
  667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556,
  556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
export function glyphWidth(ch) {
  const base = ch.normalize('NFD')[0];
  const code = base.charCodeAt(0);
  return code >= 32 && code <= 126 ? HELVETICA_WIDTHS[code - 32] : 556;
}

const runWidthUnits = new WeakMap();
function prefixUnits(item, upTo) {
  let cache = runWidthUnits.get(item);
  if (!cache) {
    cache = [0];
    for (const ch of item.str) cache.push(cache.at(-1) + glyphWidth(ch));
    runWidthUnits.set(item, cache);
  }
  return cache[upTo];
}

/** x of the left edge of character `charIndex` within its text run. */
function charX({ item, charIndex }) {
  const total = prefixUnits(item, item.str.length) || 1;
  return item.transform[4] + (item.width * prefixUnits(item, charIndex)) / total;
}

/** x of the right edge of character `charIndex`. */
const charRight = ({ item, charIndex }) => charX({ item, charIndex: charIndex + 1 });

const fontHeight = (item) => item.height || Math.hypot(item.transform[2], item.transform[3]) || 10;

/** Detect tags on one page. `view` = [x0, y0, x1, y1] of the page box. */
export function detectOnPage(items, view, pageNumber) {
  const found = [];
  for (const line of groupLines(items)) {
    const { text, map } = lineText(line);
    for (const tag of parseTags(text)) {
      const first = map[tag.start];
      const last = map[tag.end - 1];
      const x0 = charX(first);
      const x1 = charRight(last);
      const h = Math.max(...line.items.filter((it) => it === first.item || it === last.item).map(fontHeight));
      const baseline = Math.min(first.item.transform[5], last.item.transform[5]);
      const tagBox = { x: x0, y: baseline - h * 0.25, w: x1 - x0, h: h * 1.25 };
      // Anchor box: top-left at the tag's top-left (spec §14.3 step 5), shifted inside the page.
      const top = tagBox.y + tagBox.h;
      let x = x0;
      let y = top - tag.h;
      x = clamp(x, view[0] + PAGE_MARGIN, view[2] - PAGE_MARGIN - tag.w);
      y = clamp(y, view[1] + PAGE_MARGIN, view[3] - PAGE_MARGIN - tag.h);
      found.push({
        key: tag.key,
        roleKey: tag.roleKey,
        page: pageNumber,
        x: round(x),
        y: round(y),
        w: tag.w,
        h: tag.h,
        origin: 'text',
        tagBox: { x: round(tagBox.x), y: round(tagBox.y), w: round(tagBox.w), h: round(tagBox.h) },
      });
    }
  }
  return found;
}

const round = (v) => Math.round(v * 100) / 100;

/**
 * Detect anchors in a PDF.
 * @returns {{ pageCount, anchors, duplicates: [{key, pages}] }}
 */
export async function detectAnchors(pdfBytes) {
  const task = getDocument({
    data: new Uint8Array(pdfBytes),
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: 0,
  });
  const pdf = await task.promise;
  try {
    const anchors = [];
    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      const content = await page.getTextContent();
      anchors.push(...detectOnPage(content.items, page.view, p));
      page.cleanup();
    }
    const byKey = new Map();
    for (const a of anchors) byKey.set(a.key, [...(byKey.get(a.key) || []), a.page]);
    const duplicates = [...byKey.entries()].filter(([, pages]) => pages.length > 1).map(([key, pages]) => ({ key, pages }));
    return { pageCount: pdf.numPages, anchors, duplicates };
  } finally {
    await task.destroy();
  }
}
