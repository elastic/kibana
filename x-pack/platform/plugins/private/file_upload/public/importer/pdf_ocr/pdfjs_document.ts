/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getDocument, type PDFPageProxy } from 'pdfjs-dist';
import type { PdfDocument, PdfPage } from './types';

let mainThreadWorker: Promise<unknown> | undefined;

// TODO: run pdf.js in a Web Worker once its loading under Kibana's CSP is confirmed.
// Until then, importing the worker module makes pdf.js parse on the main thread.
const ensureMainThreadWorker = (): Promise<unknown> => {
  mainThreadWorker ??= import('pdfjs-dist/build/pdf.worker.mjs');
  return mainThreadWorker;
};

const canvasToPng = (canvas: HTMLCanvasElement): Promise<Blob> =>
  new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob === null) {
        reject(new Error('Failed to encode PDF page as PNG'));
        return;
      }
      resolve(blob);
    }, 'image/png');
  });

const createPdfPage = (page: PDFPageProxy): PdfPage => ({
  renderPng: async (maxLongEdge: number) => {
    const { width, height } = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: maxLongEdge / Math.max(width, height) });

    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);

    try {
      await page.render({ canvas, viewport }).promise;
      return await canvasToPng(canvas);
    } finally {
      // release the bitmap memory straight away rather than waiting for GC
      canvas.width = 0;
      canvas.height = 0;
    }
  },
  cleanup: () => {
    page.cleanup();
  },
});

/** Loads a PDF with pdf.js. */
export const loadPdfJsDocument = async (data: ArrayBuffer): Promise<PdfDocument> => {
  await ensureMainThreadWorker();
  // pdf.js takes ownership of the buffer it is given, so pass a copy
  const loadingTask = getDocument({ data: new Uint8Array(data.slice(0)) });
  const pdf = await loadingTask.promise;

  return {
    numPages: pdf.numPages,
    getPage: async (pageNumber: number) => createPdfPage(await pdf.getPage(pageNumber)),
    destroy: () => loadingTask.destroy(),
  };
};
