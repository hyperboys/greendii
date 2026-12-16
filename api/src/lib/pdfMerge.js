const path = require('path');
const fs = require('fs/promises');

const A4_PORTRAIT = [595.28, 841.89];
const IMAGE_MARGIN = 28;
const IMAGE_HEADING_SIZE = 14;
const IMAGE_HEADING_SPACE = 26;

async function loadAttachmentBytes(att) {
  const fileUrl = att.fileUrl || '';
  if (/^https?:\/\//i.test(fileUrl)) {
    const resp = await fetch(fileUrl);
    if (!resp.ok) throw new Error(`fetch failed ${resp.status}`);
    return Buffer.from(await resp.arrayBuffer());
  }
  return fs.readFile(path.join(__dirname, '../../uploads', path.basename(att.filename || '')));
}

function imageKind(att) {
  const mime = String(att.mimeType || '').toLowerCase();
  const name = String(att.originalName || att.filename || '').toLowerCase();
  if (mime === 'image/png' || name.endsWith('.png')) return 'png';
  if (['image/jpeg', 'image/jpg'].includes(mime) || /\.jpe?g$/.test(name)) return 'jpg';
  return null;
}

/**
 * Convert attachments to a single PDF: PDF files are appended page by page and
 * JPG/PNG files are placed on an A4 page each. When imageHeading is set, it is
 * printed above each image or (scaled) PDF page.
 * Unreadable files are skipped.
 * Returns null when nothing could be added.
 */
async function attachmentsToPdf(attachments, loadBytes = loadAttachmentBytes) {
  const { PDFDocument, StandardFonts } = require('pdf-lib');
  const out = await PDFDocument.create();
  let headingFont;
  for (const att of attachments || []) {
    const isPdf = String(att.mimeType || '').toLowerCase() === 'application/pdf'
      || /\.pdf$/i.test(att.originalName || att.filename || '');
    const kind = isPdf ? null : imageKind(att);
    if (!isPdf && !kind) continue;
    try {
      const bytes = await loadBytes(att);
      const heading = att.imageHeading;
      if (heading && !headingFont) headingFont = await out.embedFont(StandardFonts.HelveticaBold);
      const headingSpace = heading ? IMAGE_HEADING_SPACE : 0;
      const placeWithHeading = (embedded, sourceWidth, sourceHeight, draw) => {
        const landscape = sourceWidth > sourceHeight;
        const [pageWidth, pageHeight] = landscape ? [A4_PORTRAIT[1], A4_PORTRAIT[0]] : A4_PORTRAIT;
        const scale = Math.min((pageWidth - IMAGE_MARGIN * 2) / sourceWidth, (pageHeight - IMAGE_MARGIN * 2 - headingSpace) / sourceHeight, 1);
        const width = sourceWidth * scale;
        const height = sourceHeight * scale;
        const y = (pageHeight - height - headingSpace) / 2;
        const page = out.addPage([pageWidth, pageHeight]);
        draw(page, embedded, { x: (pageWidth - width) / 2, y, width, height });
        if (heading) {
          page.drawText(heading, {
            x: (pageWidth - headingFont.widthOfTextAtSize(heading, IMAGE_HEADING_SIZE)) / 2,
            y: y + height + 10,
            size: IMAGE_HEADING_SIZE,
            font: headingFont,
          });
        }
      };
      if (isPdf) {
        const src = await PDFDocument.load(bytes);
        let embeddedPages = null;
        if (heading) {
          // Shrink each PDF page onto a fresh page so the heading never covers its content.
          embeddedPages = await out.embedPages(src.getPages()).catch(() => null);
        }
        if (embeddedPages) {
          embeddedPages.forEach(embedded => placeWithHeading(embedded, embedded.width, embedded.height,
            (page, item, box) => page.drawPage(item, box)));
        } else {
          const copied = await out.copyPages(src, src.getPageIndices());
          copied.forEach(page => out.addPage(page));
        }
        continue;
      }
      const image = kind === 'png' ? await out.embedPng(bytes) : await out.embedJpg(bytes);
      placeWithHeading(image, image.width, image.height, (page, item, box) => page.drawImage(item, box));
    } catch {
      // Skip unreadable, encrypted or missing files so the rest of the document still prints.
    }
  }
  if (out.getPageCount() === 0) return null;
  return Buffer.from(await out.save());
}

async function mergePdfBuffers(buffers) {
  const valid = (buffers || []).filter(b => Buffer.isBuffer(b) && b.length > 0);
  if (valid.length === 0) return Buffer.alloc(0);
  if (valid.length === 1) return valid[0];
  const { PDFDocument } = require('pdf-lib');
  const merged = await PDFDocument.create();
  for (const buffer of valid) {
    try {
      const src = await PDFDocument.load(buffer);
      const copied = await merged.copyPages(src, src.getPageIndices());
      copied.forEach(page => merged.addPage(page));
    } catch {
      // Skip unreadable buffers and continue merging the remaining PDFs.
    }
  }
  return Buffer.from(await merged.save());
}

module.exports = { loadAttachmentBytes, attachmentsToPdf, mergePdfBuffers };
