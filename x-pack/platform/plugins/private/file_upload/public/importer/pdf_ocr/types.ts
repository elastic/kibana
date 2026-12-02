/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** A single page of a loaded PDF. */
export interface PdfPage {
  /** Renders the page to a PNG whose longest edge is at most `maxLongEdge` pixels. */
  renderPng: (maxLongEdge: number) => Promise<Blob>;
  /** Releases the resources held for this page. */
  cleanup: () => void;
}

/** A loaded PDF document. */
export interface PdfDocument {
  readonly numPages: number;
  /** Loads a page. `pageNumber` is 1-based. */
  getPage: (pageNumber: number) => Promise<PdfPage>;
  destroy: () => Promise<void>;
}

export type PdfDocumentLoader = (data: ArrayBuffer) => Promise<PdfDocument>;

/** OCRs one base64-encoded PNG page image and returns its Markdown. */
export type OcrPageFn = (image: string, signal?: AbortSignal) => Promise<string>;

export interface PdfOcrImporterDeps {
  loadPdfDocument: PdfDocumentLoader;
  ocrPage: OcrPageFn;
}

export interface OcrPageFailure {
  pageNumber: number;
  error: unknown;
}

export interface OcrImportDoc {
  attachment: {
    content: string;
    content_length: number;
    content_type: string;
    format: string;
  };
}
