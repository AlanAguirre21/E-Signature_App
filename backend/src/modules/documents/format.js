// Small formatting helpers shared by portal, integration API and webhooks.
export function slugify(text) {
  return (
    String(text)
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'documento'
  );
}

/** {code}_{slug(title)}_v{n}.pdf (FR-DOC-09) */
export const downloadFilename = (doc, n) => `${doc.code}_${slugify(doc.title)}_v${n}.pdf`;

export const contentDisposition = (filename) =>
  `attachment; filename="${filename.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
