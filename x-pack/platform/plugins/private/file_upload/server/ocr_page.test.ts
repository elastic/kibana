/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Readable } from 'node:stream';
import { isBoom } from '@hapi/boom';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { OCR_INFERENCE_ID, OCR_MAX_IMAGE_LONG_EDGE } from '@kbn/file-upload-common';
import {
  getOcrModels,
  ocrPageImage,
  OCR_PROMPT,
  readChatCompletionStream,
  validatePageImage,
} from './ocr_page';

/** A base64 PNG with a valid header and the given dimensions, plus some fake pixel bytes. */
const createPng = (width: number, height: number): string => {
  const header = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(header, 0);
  header.writeUInt32BE(13, 8);
  header.write('IHDR', 12, 'ascii');
  header.writeUInt32BE(width, 16);
  header.writeUInt32BE(height, 20);
  return Buffer.concat([header, Buffer.alloc(32, 1)]).toString('base64');
};

const sse = (...events: unknown[]): string =>
  events
    .map((event) => `data: ${typeof event === 'string' ? event : JSON.stringify(event)}\n\n`)
    .join('');

const chunk = (content: string) => ({ choices: [{ delta: { content } }] });

const expectStatus = async (promise: Promise<unknown>, statusCode: number) => {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e
  );
  expect(isBoom(error) && error.output.statusCode).toBe(statusCode);
};

describe('validatePageImage', () => {
  it('accepts a PNG within the size limit', () => {
    expect(() => validatePageImage(createPng(1224, 1584))).not.toThrow();
    expect(() => validatePageImage(createPng(OCR_MAX_IMAGE_LONG_EDGE, 10))).not.toThrow();
  });

  it.each([
    ['is not base64', 'not base64!'],
    [
      'is a JPEG',
      Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...new Array(40).fill(0)]).toString('base64'),
    ],
    ['is too short to hold a PNG header', Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64')],
    ['is wider than the model reads', createPng(OCR_MAX_IMAGE_LONG_EDGE + 1, 100)],
    ['is taller than the model reads', createPng(100, 3000)],
    ['has no pixels', createPng(0, 100)],
  ])('rejects an image that %s with a 400', async (_description, image) => {
    await expectStatus(
      Promise.resolve().then(() => validatePageImage(image)),
      400
    );
  });
});

describe('readChatCompletionStream', () => {
  it('joins the content of every chunk, including events split across reads', async () => {
    const body = sse(chunk('# Invoice'), chunk('\n\nTotal: '), chunk('42'), '[DONE]');
    const stream = Readable.from([body.slice(0, 20), body.slice(20, 51), body.slice(51)]);

    await expect(readChatCompletionStream(stream)).resolves.toBe('# Invoice\n\nTotal: 42');
  });

  it('ignores chunks without content', async () => {
    const stream = Readable.from([
      sse({ choices: [{ delta: {} }] }, chunk('text'), { choices: [] }),
    ]);

    await expect(readChatCompletionStream(stream)).resolves.toBe('text');
  });

  it('throws a 502 when the stream reports an error', async () => {
    const stream = Readable.from([
      sse(chunk('partial'), { error: { message: 'model overloaded' } }),
    ]);

    await expectStatus(readChatCompletionStream(stream), 502);
  });
});

const endpoint = (inferenceId: string, metadata?: object) => ({
  inference_id: inferenceId,
  task_type: 'chat_completion' as const,
  service: 'elastic',
  service_settings: {},
  ...(metadata ? { metadata } : {}),
});

const OTHER_OCR_ID = '.other-ocr-chat_completion';

const mockEndpoints = (
  esClient: ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>
) => {
  esClient.inference.get.mockResolvedValue({
    // the inference API's endpoint type does not include EIS metadata yet
    endpoints: [
      endpoint('.chat-model', { display: { name: 'Chat model' } }),
      endpoint(OTHER_OCR_ID, {
        display: { name: 'Another OCR model' },
        heuristics: { properties: ['ocr-only'] },
      }),
      endpoint(OCR_INFERENCE_ID, { display: { name: 'Jina OCR v1' } }),
    ] as Awaited<ReturnType<typeof esClient.inference.get>>['endpoints'],
  });
};

describe('getOcrModels', () => {
  it('returns ocr-only endpoints and the Jina OCR endpoint, the Jina model first', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    mockEndpoints(esClient);

    await expect(getOcrModels(esClient)).resolves.toEqual([
      { inferenceId: OCR_INFERENCE_ID, name: 'Jina OCR v1' },
      { inferenceId: OTHER_OCR_ID, name: 'Another OCR model' },
    ]);
    expect(esClient.inference.get).toHaveBeenCalledWith({ task_type: 'chat_completion' });
  });

  it('uses the inference id when an endpoint has no display name', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.inference.get.mockResolvedValue({ endpoints: [endpoint(OCR_INFERENCE_ID)] });

    await expect(getOcrModels(esClient)).resolves.toEqual([
      { inferenceId: OCR_INFERENCE_ID, name: OCR_INFERENCE_ID },
    ]);
  });

  it('returns no models when the user cannot list endpoints', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.inference.get.mockRejectedValue(
      Object.assign(new Error('forbidden'), { statusCode: 403 })
    );

    await expect(getOcrModels(esClient)).resolves.toEqual([]);
  });

  it('rethrows other errors', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    const error = Object.assign(new Error('boom'), { statusCode: 500 });
    esClient.inference.get.mockRejectedValue(error);

    await expect(getOcrModels(esClient)).rejects.toBe(error);
  });
});

describe('ocrPageImage', () => {
  it('sends the image and prompt to the chosen OCR endpoint and returns the Markdown', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    mockEndpoints(esClient);
    esClient.transport.request.mockResolvedValue(
      Readable.from([sse(chunk('page text'), '[DONE]')])
    );
    const image = createPng(1000, 1000);
    const { signal } = new AbortController();

    await expect(ocrPageImage(esClient, image, OTHER_OCR_ID, signal)).resolves.toBe('page text');

    expect(esClient.transport.request).toHaveBeenCalledTimes(1);
    const [params, options] = esClient.transport.request.mock.calls[0];
    expect(params).toEqual(
      expect.objectContaining({
        method: 'POST',
        path: `/_inference/chat_completion/${encodeURIComponent(OTHER_OCR_ID)}/_stream`,
        body: {
          messages: [
            {
              role: 'user',
              content: [
                { type: 'image_url', image_url: { url: `data:image/png;base64,${image}` } },
                { type: 'text', text: OCR_PROMPT },
              ],
            },
          ],
        },
      })
    );
    expect(options).toEqual(expect.objectContaining({ asStream: true, signal }));
  });

  it('rejects an endpoint that is not an OCR model with a 400', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    mockEndpoints(esClient);

    await expectStatus(ocrPageImage(esClient, createPng(100, 100), '.chat-model'), 400);
    expect(esClient.transport.request).not.toHaveBeenCalled();
  });

  it('does not call Elasticsearch for an invalid image', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();

    await expectStatus(ocrPageImage(esClient, createPng(5000, 5000), OCR_INFERENCE_ID), 400);
    expect(esClient.inference.get).not.toHaveBeenCalled();
    expect(esClient.transport.request).not.toHaveBeenCalled();
  });
});
