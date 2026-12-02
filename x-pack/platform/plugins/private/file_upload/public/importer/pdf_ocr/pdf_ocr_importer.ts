/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fromByteArray } from 'base64-js';
import { i18n } from '@kbn/i18n';
import {
  AbortError,
  isAbortError,
  OCR_MAX_IMAGE_LONG_EDGE,
  type ImportResults,
} from '@kbn/file-upload-common';
import { TikaImporter } from '../tika_importer';
import { IMPORT_RETRIES } from '../importer';
import { callOcrPageRoute } from '../routes';
import type {
  OcrImportDoc,
  OcrPageFailure,
  PdfDocument,
  PdfOcrImporterDeps,
  PdfPage,
} from './types';

export const MAX_RENDER_LONG_EDGE = OCR_MAX_IMAGE_LONG_EDGE;
export const MAX_OCR_PAGES = 500;
export const PAGES_IN_FLIGHT = 3;
/** Share of the progress bar used by OCR; the final import uses the rest. */
export const OCR_PROGRESS_SHARE = 95;

/** Dependencies that render pages with pdf.js and OCR them with the given inference endpoint. */
export const createPdfOcrImporterDeps = (inferenceId: string): PdfOcrImporterDeps => ({
  loadPdfDocument: async (data) => {
    // loaded on demand so pdf.js is only downloaded when an OCR import runs
    const { loadPdfJsDocument } = await import('./pdfjs_document');
    return loadPdfJsDocument(data);
  },
  ocrPage: (image, signal) => callOcrPageRoute({ image, inferenceId, signal }),
});

const getHttpStatus = (error: unknown): number | undefined => {
  if (typeof error !== 'object' || error === null || !('response' in error)) {
    return undefined;
  }
  const { response } = error as { response?: { status?: number } };
  return response?.status;
};

const isRetryable = (error: unknown): boolean => {
  const status = getHttpStatus(error);
  return status === undefined || status < 400 || status >= 500;
};

const blobToBase64 = async (blob: Blob): Promise<string> =>
  fromByteArray(new Uint8Array(await blob.arrayBuffer()));

const failedPagePlaceholder = (pageNumber: number): string =>
  i18n.translate('xpack.fileUpload.pdfOcrImporter.pageFailedPlaceholder', {
    defaultMessage: '[page {pageNumber}: OCR failed]',
    values: { pageNumber },
  });

/** Joins the page texts into one document shaped like a Tika import. */
export const createOcrDoc = (pages: string[]): OcrImportDoc => {
  const content = pages.map((text, i) => `<!-- page ${i + 1} -->\n${text.trim()}`).join('\n\n');
  return {
    attachment: {
      content,
      content_length: content.length,
      content_type: 'application/pdf',
      format: 'markdown',
    },
  };
};

/**
 * Imports a PDF as one document whose text comes from OCR. Every page is rendered to a PNG
 * in the browser and sent to the OCR route on its own, so all pages are transcribed the same way.
 */
export class PdfOcrImporter extends TikaImporter {
  private pdfData: ArrayBuffer | null = null;
  private pageFailures: OcrPageFailure[] = [];

  constructor(private readonly deps: PdfOcrImporterDeps) {
    super();
  }

  public read(data: ArrayBuffer) {
    this.pdfData = data;
    return { success: true };
  }

  /** Pages whose OCR failed after all retries. Their text is replaced by a placeholder. */
  public getPageFailures(): OcrPageFailure[] {
    return this.pageFailures;
  }

  public async import(
    index: string,
    ingestPipelineId: string,
    setImportProgress: (progress: number) => void,
    signal?: AbortSignal
  ): Promise<ImportResults> {
    if (this.pdfData === null) {
      return {
        success: false,
        error: i18n.translate('xpack.fileUpload.pdfOcrImporter.noDataErrorMessage', {
          defaultMessage: 'No PDF data has been read',
        }),
      };
    }

    let pages: string[];
    try {
      pages = await this.extractPages(this.pdfData, setImportProgress, signal);
    } catch (error) {
      if (isAbortError(error)) {
        throw error;
      }
      return { success: false, error };
    }

    this._docArray = [createOcrDoc(pages)];

    return super.import(
      index,
      ingestPipelineId,
      (progress) =>
        setImportProgress(OCR_PROGRESS_SHARE + (progress * (100 - OCR_PROGRESS_SHARE)) / 100),
      signal
    );
  }

  private async extractPages(
    data: ArrayBuffer,
    setImportProgress: (progress: number) => void,
    signal?: AbortSignal
  ): Promise<string[]> {
    this.pageFailures = [];
    const pdf = await this.deps.loadPdfDocument(data);

    try {
      const { numPages } = pdf;
      if (numPages > MAX_OCR_PAGES) {
        throw new Error(
          i18n.translate('xpack.fileUpload.pdfOcrImporter.tooManyPagesErrorMessage', {
            defaultMessage:
              'This PDF has {numPages} pages. OCR supports up to {maxPages} pages per file.',
            values: { numPages, maxPages: MAX_OCR_PAGES },
          })
        );
      }

      const pages = new Array<string>(numPages);
      let pagesDone = 0;
      let nextPage = 1;

      const worker = async () => {
        while (nextPage <= numPages) {
          if (signal?.aborted) {
            throw new AbortError();
          }
          const pageNumber = nextPage++;
          pages[pageNumber - 1] = await this.extractPage(pdf, pageNumber, signal);
          pagesDone++;
          setImportProgress((pagesDone / numPages) * OCR_PROGRESS_SHARE);
        }
      };

      await Promise.all(Array.from({ length: Math.min(PAGES_IN_FLIGHT, numPages) }, worker));

      if (numPages > 0 && this.pageFailures.length === numPages) {
        throw new Error(
          i18n.translate('xpack.fileUpload.pdfOcrImporter.allPagesFailedErrorMessage', {
            defaultMessage: 'OCR could not be completed for any page of this PDF.',
          })
        );
      }

      return pages;
    } finally {
      await pdf.destroy();
    }
  }

  private async extractPage(
    pdf: PdfDocument,
    pageNumber: number,
    signal?: AbortSignal
  ): Promise<string> {
    const page = await pdf.getPage(pageNumber);
    try {
      return await this.ocrPage(page, pageNumber, signal);
    } finally {
      page.cleanup();
    }
  }

  private async ocrPage(page: PdfPage, pageNumber: number, signal?: AbortSignal): Promise<string> {
    const image = await blobToBase64(await page.renderPng(MAX_RENDER_LONG_EDGE));

    let lastError: unknown;
    for (let attempt = 0; attempt < IMPORT_RETRIES; attempt++) {
      if (signal?.aborted) {
        throw new AbortError();
      }
      try {
        return await this.deps.ocrPage(image, signal);
      } catch (error) {
        if (isAbortError(error) || signal?.aborted) {
          throw new AbortError();
        }
        lastError = error;
        if (!isRetryable(error)) {
          break;
        }
      }
    }

    this.pageFailures.push({ pageNumber, error: lastError });
    return failedPagePlaceholder(pageNumber);
  }
}
