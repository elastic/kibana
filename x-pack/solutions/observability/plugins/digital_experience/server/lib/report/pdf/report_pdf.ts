/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PDFFont, PDFPage } from 'pdf-lib';
import { PDFDocument, PDFHexString, StandardFonts, rgb } from 'pdf-lib';
import { REPORT_LINK_PATTERN } from '../../../../common/report_link';

/**
 * A report as a designed PDF, drawn from data with no screenshot: a header with the subject and
 * its scope, an optional callout, a table per section and a footer. A report type describes its
 * document as a `PdfReport` and has it rendered; it brings its own wording and number formats.
 */

type PdfColor = ReturnType<typeof rgb>;

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MARGIN = 40;
export const PDF_CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;

const COLOR = {
  header: rgb(0.07, 0.2, 0.35),
  text: rgb(0.1, 0.12, 0.16),
  subdued: rgb(0.42, 0.45, 0.5),
  stripe: rgb(0.96, 0.97, 0.98),
  rule: rgb(0.85, 0.87, 0.9),
  white: rgb(1, 1, 1),
  good: rgb(0.05, 0.66, 0.46),
  needsImprovement: rgb(0.96, 0.65, 0.0),
  poor: rgb(0.74, 0.16, 0.14),
  link: rgb(0.0, 0.38, 0.8),
} as const;

/** How a piece of text or a callout is colored: a status, or plain and subdued text. */
export type PdfTone = 'good' | 'needsImprovement' | 'poor' | 'subdued' | 'text' | 'link';

const TONE_COLOR: Record<PdfTone, PdfColor> = {
  good: COLOR.good,
  needsImprovement: COLOR.needsImprovement,
  poor: COLOR.poor,
  subdued: COLOR.subdued,
  text: COLOR.text,
  link: COLOR.link,
};

export interface PdfCell {
  text: string;
  tone?: PdfTone;
  bold?: boolean;
  /** An absolute http(s) URL the text opens; it is drawn as a link. Ignored for any other URL. */
  link?: string;
}

/** The shares of good, needs improvement and poor samples, drawn as a bar under a row's first cell. */
export interface PdfShares {
  good: number;
  needsImprovement: number;
  poor: number;
  /** Written next to the bar. */
  label: string;
}

export interface PdfRow {
  /** One cell per column. */
  cells: PdfCell[];
  shares?: PdfShares;
}

export interface PdfColumn {
  heading: string;
  align: 'left' | 'right';
  /** Where the text starts (left) or ends (right), from the left edge of the content. */
  offset: number;
  /** The text is shortened to fit, `PDF_CONTENT_WIDTH` when left out. */
  maxWidth?: number;
}

export interface PdfTable {
  title: string;
  columns: PdfColumn[];
  rows: PdfRow[];
  /** Move the table to the next page rather than split it, for one that fits on a page. */
  keepTogether?: boolean;
}

export interface PdfCallout {
  tone: PdfTone;
  title: string;
  details: string;
}

export interface PdfScopeLine {
  text: string;
  /** Bold, like the environment: the first line of the scope. */
  emphasis?: boolean;
  /** An absolute http(s) URL the line opens; it is drawn as a link. Ignored for any other URL. */
  link?: string;
}

export interface PdfReport {
  /** The file's title in a PDF reader. */
  documentTitle: string;
  /** The small text above the subject. */
  title: string;
  /** The large text of the header, like an application name. */
  subject: string;
  scope: PdfScopeLine[];
  callout?: PdfCallout;
  tables: PdfTable[];
  /** Written at the foot of the last page. */
  footer: string;
  generatedAt: number;
}

/** A moment as `2026-11-16 08:00 UTC`. */
export const formatUtcDateTime = (timestamp: number): string => {
  const date = new Date(timestamp);
  // A date that cannot be written, like one out of range, is not a reason to fail the report.
  return Number.isNaN(date.getTime())
    ? '-'
    : `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
};

interface Fonts {
  regular: PDFFont;
  bold: PDFFont;
}

const characterSets = new WeakMap<PDFFont, Set<number>>();

/** The characters a font encodes, read once per font: it is a list of thousands. */
const characterSetOf = (font: PDFFont): Set<number> => {
  const known = characterSets.get(font);
  if (known) {
    return known;
  }
  const characters = new Set(font.getCharacterSet());
  characterSets.set(font, characters);
  return characters;
};

/** Standard PDF fonts only encode Latin-1 text; anything else, e.g. in an application name, is replaced. */
const toEncodable = (font: PDFFont, text: string): string => {
  const supported = characterSetOf(font);
  return Array.from(text.replace(/\s+/g, ' '))
    .map((character) => (supported.has(character.codePointAt(0) ?? -1) ? character : '?'))
    .join('');
};

const ELLIPSIS = '...';

/** The text, or the most of its start that fits `maxWidth` followed by an ellipsis. */
const fit = (font: PDFFont, size: number, text: string, maxWidth: number): string => {
  const safe = toEncodable(font, text);
  if (font.widthOfTextAtSize(safe, size) <= maxWidth) {
    return safe;
  }
  // The longest start that fits, by bisection: each step measures once, however long the text is.
  let low = 1;
  let high = safe.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (font.widthOfTextAtSize(`${safe.slice(0, middle)}${ELLIPSIS}`, size) <= maxWidth) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  return `${safe.slice(0, low)}${ELLIPSIS}`;
};

/** The link a PDF can open, or `undefined`, so a cell is not styled as a link that does nothing. */
const safeLink = (link: string | undefined): string | undefined =>
  link && REPORT_LINK_PATTERN.test(link) ? link : undefined;

class Canvas {
  private page: PDFPage;
  public y: number;

  constructor(
    private readonly doc: PDFDocument,
    private readonly fonts: Fonts
  ) {
    this.page = doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    this.y = PAGE_HEIGHT - MARGIN;
  }

  /** Starts a new page when `height` does not fit on this one; whether it did. */
  ensureSpace(height: number): boolean {
    if (this.y - height >= MARGIN + 20) {
      return false;
    }
    this.page = this.doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    this.y = PAGE_HEIGHT - MARGIN;
    return true;
  }

  text(
    text: string,
    x: number,
    y: number,
    {
      size = 10,
      bold = false,
      color = COLOR.text,
      align = 'left',
      maxWidth = PDF_CONTENT_WIDTH,
      link,
    }: {
      size?: number;
      bold?: boolean;
      color?: PdfColor;
      align?: 'left' | 'right';
      maxWidth?: number;
      link?: string;
    } = {}
  ): void {
    const font = bold ? this.fonts.bold : this.fonts.regular;
    const safe = fit(font, size, text, maxWidth);
    const width = font.widthOfTextAtSize(safe, size);
    const left = align === 'right' ? x - width : x;
    this.page.drawText(safe, { x: left, y, size, font, color });
    if (link) {
      // Underlined, so it reads as a link in a print as well.
      this.rect(left, y - 1.5, width, 0.5, color);
      this.linkArea(link, left, y - 3, width, size + 3);
    }
  }

  /** Makes the area open `url`, with no border drawn around it. */
  private linkArea(url: string, x: number, y: number, width: number, height: number): void {
    const { context } = this.doc;
    const annotation = context.obj({
      Type: 'Annot',
      Subtype: 'Link',
      Rect: [x, y, x + width, y + height],
      Border: [0, 0, 0],
      // Hex, not a literal string: `PDFString.of` does not escape, so a `)` in the URL would end it.
      A: {
        Type: 'Action',
        S: 'URI',
        URI: PDFHexString.of(Buffer.from(url, 'latin1').toString('hex')),
      },
    });
    this.page.node.addAnnot(context.register(annotation));
  }

  rect(x: number, y: number, width: number, height: number, color: PdfColor): void {
    this.page.drawRectangle({ x, y, width, height, color });
  }
}

const PDF_PRODUCER = 'Elastic Kibana';
const PDF_CREATOR = 'Elastic Digital Experience';

const HEADER_HEIGHT = 96;

const drawHeader = (canvas: Canvas, { title, subject, scope }: PdfReport): void => {
  canvas.rect(0, PAGE_HEIGHT - HEADER_HEIGHT, PAGE_WIDTH, HEADER_HEIGHT, COLOR.header);
  canvas.text(title, MARGIN, PAGE_HEIGHT - 38, { size: 11, color: COLOR.white });
  canvas.text(subject, MARGIN, PAGE_HEIGHT - 66, { size: 22, bold: true, color: COLOR.white });
  canvas.y = PAGE_HEIGHT - HEADER_HEIGHT - 24;

  scope.forEach(({ text, emphasis, link: scopeLink }, index) => {
    const link = safeLink(scopeLink);
    canvas.text(
      text,
      MARGIN,
      canvas.y,
      link
        ? { size: 9, bold: true, color: COLOR.link, link }
        : emphasis
          ? { size: 10, bold: true }
          : { size: 9, color: COLOR.subdued }
    );
    if (index === scope.length - 1) {
      canvas.y -= 30;
    } else {
      canvas.y -= emphasis ? 16 : 13;
    }
  });
};

const drawCallout = (canvas: Canvas, { tone, title, details }: PdfCallout): void => {
  const height = 38;
  canvas.ensureSpace(height + 16);
  const bottom = canvas.y - height;
  canvas.rect(MARGIN, bottom, PDF_CONTENT_WIDTH, height, COLOR.stripe);
  canvas.rect(MARGIN, bottom, 4, height, TONE_COLOR[tone]);
  canvas.text(title, MARGIN + 14, bottom + 22, {
    size: 10,
    bold: true,
    maxWidth: PDF_CONTENT_WIDTH - 24,
  });
  canvas.text(details, MARGIN + 14, bottom + 9, {
    size: 8,
    color: COLOR.subdued,
    maxWidth: PDF_CONTENT_WIDTH - 24,
  });
  canvas.y = bottom - 24;
};

const ROW_HEIGHT = 24;
const ROW_WITH_SHARES_HEIGHT = 34;
const SHARES_BAR_WIDTH = 200;

/** A share is between none and all of the samples, whatever the data says. */
const toShare = (value: number): number =>
  Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;

const drawShares = (canvas: Canvas, shares: PdfShares, x: number, y: number): void => {
  let left = x;
  [
    [shares.good, COLOR.good],
    [shares.needsImprovement, COLOR.needsImprovement],
    [shares.poor, COLOR.poor],
  ].forEach(([share, color]) => {
    const width = toShare(share as number) * SHARES_BAR_WIDTH;
    if (width > 0) {
      canvas.rect(left, y, width, 4, color as PdfColor);
      left += width;
    }
  });
  canvas.text(shares.label, x + SHARES_BAR_WIDTH + 8, y - 1, {
    size: 7,
    color: COLOR.subdued,
    maxWidth: 200,
  });
};

const rowHeightOf = ({ shares }: PdfRow): number => (shares ? ROW_WITH_SHARES_HEIGHT : ROW_HEIGHT);

const drawHeadings = (canvas: Canvas, columns: PdfColumn[]): void => {
  columns.forEach(({ heading, align, offset }) =>
    canvas.text(heading, MARGIN + offset, canvas.y, {
      size: 8,
      bold: true,
      color: COLOR.subdued,
      align,
    })
  );
  canvas.y -= 6;
  canvas.rect(MARGIN, canvas.y, PDF_CONTENT_WIDTH, 0.75, COLOR.rule);
};

const drawTable = (canvas: Canvas, { title, columns, rows, keepTogether }: PdfTable): void => {
  canvas.ensureSpace(
    keepTogether ? 60 + rows.reduce((height, row) => height + rowHeightOf(row), 0) : 60
  );
  canvas.text(title, MARGIN, canvas.y, { size: 13, bold: true });
  canvas.y -= 18;
  drawHeadings(canvas, columns);

  rows.forEach((row, index) => {
    const rowHeight = rowHeightOf(row);
    // The rows go on at the top of the next page, under the headings again.
    if (!keepTogether && canvas.ensureSpace(rowHeight)) {
      drawHeadings(canvas, columns);
    }
    const top = canvas.y;
    const bottom = top - rowHeight;
    if (index % 2 === 0) {
      canvas.rect(MARGIN, bottom, PDF_CONTENT_WIDTH, rowHeight, COLOR.stripe);
    }
    const baseline = row.shares ? top - 15 : top - rowHeight / 2 - 3;
    row.cells.forEach(({ text, tone = 'text', bold = false, link: cellLink }, column) => {
      const { align, offset, maxWidth } = columns[column];
      const link = safeLink(cellLink);
      canvas.text(text, MARGIN + offset, baseline, {
        size: 10,
        bold,
        color: link ? COLOR.link : TONE_COLOR[tone],
        align,
        ...(maxWidth ? { maxWidth } : {}),
        ...(link ? { link } : {}),
      });
    });
    if (row.shares) {
      drawShares(canvas, row.shares, MARGIN + columns[0].offset, bottom + 8);
    }
    canvas.y = bottom;
  });
  canvas.y -= 24;
};

/** Renders the report as a PDF: its header, callout and a table per section. */
export const renderReportPdf = async (report: PdfReport): Promise<Uint8Array> => {
  const doc = await PDFDocument.create();
  doc.setTitle(report.documentTitle);
  // pdf-lib names itself as the producer and creator otherwise.
  doc.setProducer(PDF_PRODUCER);
  doc.setCreator(PDF_CREATOR);
  doc.setCreationDate(new Date(report.generatedAt));
  const fonts: Fonts = {
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
  };

  const canvas = new Canvas(doc, fonts);
  drawHeader(canvas, report);
  if (report.callout) {
    drawCallout(canvas, report.callout);
  }
  report.tables.forEach((table) => drawTable(canvas, table));
  canvas.text(report.footer, MARGIN, MARGIN - 10, { size: 8, color: COLOR.subdued });

  return doc.save();
};
