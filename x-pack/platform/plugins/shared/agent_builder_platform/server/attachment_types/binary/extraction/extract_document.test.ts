/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { DOCUMENT_EXTRACTION_TIMEOUT_MS } from './constants';
import { extractDocument } from './extract_document';

describe('extractDocument', () => {
  const logger = loggingSystemMock.createLogger();
  const pdf = Buffer.from('%PDF-1.7 fake');
  const request = jest.fn();
  const esClient = { transport: { request } } as unknown as ElasticsearchClient;
  const endpointId = '.my-reader';

  const run = (signal?: AbortSignal) =>
    extractDocument({ esClient, endpointId, pdf, fileId: 'file-abc', signal, logger });

  beforeEach(() => {
    jest.clearAllMocks();
    request.mockResolvedValue({
      document_extraction: [{ content: '# Invoice\n\nTotal: 145', format: 'markdown' }],
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('sends the PDF as base64 to the given document extraction endpoint', async () => {
    await run();

    expect(request).toHaveBeenCalledTimes(1);
    const [params, options] = request.mock.calls[0];
    expect(params).toEqual({
      method: 'POST',
      path: '/_inference/document_extraction/.my-reader',
      querystring: { timeout: '90s' },
      body: {
        input: [
          {
            content: {
              type: 'pdf',
              format: 'base64',
              value: `data:application/pdf;base64,${pdf.toString('base64')}`,
            },
          },
        ],
      },
    });
    expect(options).toEqual({
      signal: expect.any(AbortSignal),
      requestTimeout: DOCUMENT_EXTRACTION_TIMEOUT_MS,
    });
  });

  it('returns the markdown of the first result', async () => {
    await expect(run()).resolves.toBe('# Invoice\n\nTotal: 145');
  });

  it.each([
    ['has no result', {}],
    ['has an empty result list', { document_extraction: [] }],
    ['has a result without content', { document_extraction: [{ format: 'markdown' }] }],
  ])('fails when the response %s', async (_name, response) => {
    request.mockResolvedValue(response);

    await expect(run()).rejects.toMatchObject({
      message: 'Could not read the file. Try again later.',
      meta: { binaryErrorCode: 'extraction_failed' },
    });
    expect(logger.error).toHaveBeenCalled();
  });

  it.each([
    ['empty', ''],
    ['only white space', ' \n\n '],
  ])('fails with no_text when the content is %s', async (_name, content) => {
    request.mockResolvedValue({ document_extraction: [{ content, format: 'markdown' }] });

    await expect(run()).rejects.toMatchObject({
      message: 'This PDF has no readable text.',
      meta: { binaryErrorCode: 'no_text' },
    });
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('logs the real cause and fails with a plain message when ES fails', async () => {
    request.mockRejectedValue(
      Object.assign(new Error('bad gateway'), { meta: { body: { error: 'reader down' } } })
    );

    await expect(run()).rejects.toThrow('Could not read the file. Try again later.');
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('reader down'));
  });

  it('fails with a timeout error when the time budget is used up', async () => {
    jest.useFakeTimers();
    request.mockImplementation(
      (_params, { signal }: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        })
    );

    const result = run();
    const expectation = expect(result).rejects.toThrow(
      'Reading the file took too long. Try a smaller file.'
    );
    await jest.advanceTimersByTimeAsync(DOCUMENT_EXTRACTION_TIMEOUT_MS);

    await expectation;
  });

  it('fails with a timeout error when the ES client times out', async () => {
    const timeoutError = new Error('Request timed out');
    timeoutError.name = 'TimeoutError';
    request.mockRejectedValue(timeoutError);

    await expect(run()).rejects.toThrow('Reading the file took too long. Try a smaller file.');
  });

  it('cancels the ES call and rethrows when the caller aborts', async () => {
    let esSignal: AbortSignal | undefined;
    request.mockImplementation(
      (_params, { signal }: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          esSignal = signal;
          signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        })
    );
    const callerController = new AbortController();

    const result = run(callerController.signal);
    callerController.abort();

    await expect(result).rejects.toThrow('aborted');
    expect(esSignal?.aborted).toBe(true);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('does not call ES when the caller already aborted', async () => {
    const callerController = new AbortController();
    callerController.abort();

    await expect(run(callerController.signal)).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  });
});
