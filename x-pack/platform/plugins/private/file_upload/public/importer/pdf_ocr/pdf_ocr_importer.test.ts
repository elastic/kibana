/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AbortError } from '@kbn/file-upload-common';
import { callImportRoute } from '../routes';
import {
  createOcrDoc,
  MAX_OCR_PAGES,
  MAX_RENDER_LONG_EDGE,
  OCR_PROGRESS_SHARE,
  PdfOcrImporter,
} from './pdf_ocr_importer';
import type { PdfDocument, PdfOcrImporterDeps, PdfPage } from './types';

jest.mock('../routes', () => ({
  callImportRoute: jest.fn(),
  callInitializeImportRoute: jest.fn(),
  callOcrPageRoute: jest.fn(),
}));

const mockCallImportRoute = callImportRoute as jest.MockedFunction<typeof callImportRoute>;

interface FakePage extends PdfPage {
  renderPng: jest.Mock<Promise<Blob>, [number]>;
  cleanup: jest.Mock<void, []>;
}

const createFakePage = (imageByte: number): FakePage => ({
  renderPng: jest.fn(
    async (_maxLongEdge: number) =>
      ({ arrayBuffer: async () => new Uint8Array([imageByte]).buffer }) as unknown as Blob
  ),
  cleanup: jest.fn(),
});

/** Creates a fake PDF whose page n renders to an image of the single byte n. */
const createFakePdf = (numPages: number) => {
  const pages = Array.from({ length: numPages }, (_, i) => createFakePage(i + 1));
  const pdf: PdfDocument & { destroy: jest.Mock; getPage: jest.Mock } = {
    numPages: pages.length,
    getPage: jest.fn(async (pageNumber: number) => pages[pageNumber - 1]),
    destroy: jest.fn(async () => {}),
  };
  return { pdf, pages };
};

// the base64 of a single byte n, as produced by the fake pages
const imageForPage = (pageNumber: number) => Buffer.from([pageNumber]).toString('base64');

const httpError = (status: number) =>
  Object.assign(new Error(`HTTP ${status}`), { response: { status } });

const createImporter = (pdf: PdfDocument, ocrPage: PdfOcrImporterDeps['ocrPage']) => {
  const importer = new PdfOcrImporter({ loadPdfDocument: async () => pdf, ocrPage });
  importer.read(new ArrayBuffer(8));
  return importer;
};

const runImport = (importer: PdfOcrImporter, setProgress = jest.fn(), signal?: AbortSignal) =>
  importer.import('my-index', 'my-pipeline', setProgress, signal);

const getImportedDoc = () => {
  const [[{ data }]] = mockCallImportRoute.mock.calls;
  return data;
};

describe('PdfOcrImporter', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCallImportRoute.mockResolvedValue({
      success: true,
      failures: [],
      docCount: 1,
      index: 'my-index',
      pipelineId: 'my-pipeline',
    });
  });

  it('OCRs every page and imports one document', async () => {
    const { pdf, pages } = createFakePdf(3);
    const ocrPage = jest.fn(async (image: string) => `markdown for ${image}`);

    const result = await runImport(createImporter(pdf, ocrPage));

    expect(result).toEqual({ success: true, failures: [], docCount: 1 });
    expect(ocrPage).toHaveBeenCalledTimes(3);
    pages.forEach((page) => expect(page.renderPng).toHaveBeenCalledWith(MAX_RENDER_LONG_EDGE));

    expect(mockCallImportRoute).toHaveBeenCalledTimes(1);
    expect(mockCallImportRoute).toHaveBeenCalledWith(
      expect.objectContaining({ index: 'my-index', ingestPipelineId: 'my-pipeline' })
    );
    expect(getImportedDoc()).toEqual([
      createOcrDoc([
        `markdown for ${imageForPage(1)}`,
        `markdown for ${imageForPage(2)}`,
        `markdown for ${imageForPage(3)}`,
      ]),
    ]);
  });

  it('keeps pages in order when OCR requests finish out of order', async () => {
    const { pdf } = createFakePdf(3);
    // earlier pages take longer, so they finish last
    const delays: Record<string, number> = {
      [imageForPage(1)]: 30,
      [imageForPage(2)]: 15,
      [imageForPage(3)]: 0,
    };
    const ocrPage = jest.fn(
      (image: string) =>
        new Promise<string>((resolve) => setTimeout(() => resolve(image), delays[image]))
    );

    await runImport(createImporter(pdf, ocrPage));

    const [{ attachment }] = getImportedDoc() as ReturnType<typeof createOcrDoc>[];
    expect(attachment.content).toBe(
      createOcrDoc([imageForPage(1), imageForPage(2), imageForPage(3)]).attachment.content
    );
  });

  it('retries a failed OCR request', async () => {
    const { pdf } = createFakePdf(1);
    const ocrPage = jest
      .fn()
      .mockRejectedValueOnce(httpError(503))
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce('recovered');
    const importer = createImporter(pdf, ocrPage);

    await runImport(importer);

    expect(ocrPage).toHaveBeenCalledTimes(3);
    expect(importer.getPageFailures()).toEqual([]);
  });

  it('does not retry a 4xx error and inserts a placeholder for the page', async () => {
    const { pdf } = createFakePdf(2);
    const error = httpError(400);
    const ocrPage = jest.fn(async (image: string) => {
      if (image === imageForPage(2)) {
        throw error;
      }
      return 'page one';
    });
    const importer = createImporter(pdf, ocrPage);

    const result = await runImport(importer);

    expect(result.success).toBe(true);
    expect(ocrPage).toHaveBeenCalledTimes(2);
    expect(importer.getPageFailures()).toEqual([{ pageNumber: 2, error }]);
    const [{ attachment }] = getImportedDoc() as ReturnType<typeof createOcrDoc>[];
    expect(attachment.content).toContain('[page 2: OCR failed]');
  });

  it('fails without importing when every OCR request fails', async () => {
    const { pdf } = createFakePdf(3);
    const ocrPage = jest.fn(async () => {
      throw httpError(400);
    });

    const result = await runImport(createImporter(pdf, ocrPage));

    expect(result.success).toBe(false);
    expect(mockCallImportRoute).not.toHaveBeenCalled();
    expect(pdf.destroy).toHaveBeenCalled();
  });

  it('fails without importing when the PDF has too many pages', async () => {
    const { pdf } = createFakePdf(MAX_OCR_PAGES + 1);
    const ocrPage = jest.fn();

    const result = await runImport(createImporter(pdf, ocrPage));

    expect(result.success).toBe(false);
    expect(ocrPage).not.toHaveBeenCalled();
    expect(mockCallImportRoute).not.toHaveBeenCalled();
  });

  it('throws an AbortError and cleans up when the signal is aborted', async () => {
    const { pdf, pages } = createFakePdf(5);
    const controller = new AbortController();
    const ocrPage = jest.fn(async () => {
      controller.abort();
      throw new AbortError();
    });

    await expect(
      runImport(createImporter(pdf, ocrPage), jest.fn(), controller.signal)
    ).rejects.toBeInstanceOf(AbortError);

    expect(mockCallImportRoute).not.toHaveBeenCalled();
    expect(pdf.destroy).toHaveBeenCalled();
    // every page that was loaded was also cleaned up
    const cleanups = pages.reduce((total, page) => total + page.cleanup.mock.calls.length, 0);
    expect(cleanups).toBe(pdf.getPage.mock.calls.length);
  });

  it('reports OCR progress first, then the import progress', async () => {
    const { pdf, pages } = createFakePdf(4);
    const setProgress = jest.fn();

    await runImport(
      createImporter(pdf, async () => 'text'),
      setProgress
    );

    const progress = setProgress.mock.calls.map(([value]) => value);
    expect(progress).toEqual([...progress].sort((a, b) => a - b));
    expect(progress).toContain(OCR_PROGRESS_SHARE);
    expect(progress.at(-1)).toBe(100);
    expect(pdf.destroy).toHaveBeenCalled();
    pages.forEach((page) => expect(page.cleanup).toHaveBeenCalledTimes(1));
  });

  it('fails when no PDF data has been read', async () => {
    const { pdf } = createFakePdf(1);
    const importer = new PdfOcrImporter({ loadPdfDocument: async () => pdf, ocrPage: jest.fn() });

    const result = await runImport(importer);

    expect(result.success).toBe(false);
  });
});
