/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Readable } from 'node:stream';
import { badGateway, badRequest } from '@hapi/boom';
import { createParser } from 'eventsource-parser';
import type { InferenceInferenceEndpointInfo } from '@elastic/elasticsearch/lib/api/types';
import type { ElasticsearchClient } from '@kbn/core/server';
import {
  OCR_INFERENCE_ID,
  OCR_MAX_IMAGE_LONG_EDGE,
  type OcrModel,
} from '@kbn/file-upload-common';

export const OCR_PROMPT =
  'Transcribe this page into clean Markdown, preserving reading order. Represent tables as HTML tables.';

/** Timeout for OCR of a single page. */
export const OCR_PAGE_TIMEOUT_MS = 2 * 60 * 1000;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// signature (8) + IHDR length and type (8) + width (4) + height (4)
const PNG_HEADER_BYTES = 24;
// enough base64 characters to decode the header
const PNG_HEADER_BASE64_CHARS = Math.ceil(PNG_HEADER_BYTES / 3) * 4;
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

/** Endpoint metadata property that marks models which only do OCR. */
const OCR_ONLY_PROPERTY = 'ocr-only';

// Elasticsearch's endpoint type does not include EIS metadata yet
interface EndpointMetadata {
  display?: { name?: string };
  heuristics?: { properties?: string[] };
}

interface ChatCompletionChunk {
  choices?: Array<{ delta?: { content?: string | null } }>;
  error?: { message?: string; reason?: string; type?: string } | string;
}

/** Throws a 400 error unless `image` is a base64 PNG no larger than the model reads. */
export const validatePageImage = (image: string): void => {
  if (!BASE64_PATTERN.test(image)) {
    throw badRequest('Page image must be base64 encoded');
  }

  const header = Buffer.from(image.slice(0, PNG_HEADER_BASE64_CHARS), 'base64');
  if (
    header.length < PNG_HEADER_BYTES ||
    !header.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE) ||
    header.toString('ascii', 12, 16) !== 'IHDR'
  ) {
    throw badRequest('Page image must be a PNG');
  }

  const width = header.readUInt32BE(16);
  const height = header.readUInt32BE(20);
  if (width === 0 || height === 0) {
    throw badRequest('Page image has no pixels');
  }
  if (Math.max(width, height) > OCR_MAX_IMAGE_LONG_EDGE) {
    throw badRequest(
      `Page image is ${width}x${height}px; its longest edge must be at most ${OCR_MAX_IMAGE_LONG_EDGE}px`
    );
  }
};

const getErrorMessage = (error: NonNullable<ChatCompletionChunk['error']>): string =>
  typeof error === 'string'
    ? error
    : (error.message ?? error.reason ?? error.type ?? 'unknown error');

/** Reads a chat completion SSE stream and returns the concatenated message content. */
export const readChatCompletionStream = async (stream: Readable): Promise<string> => {
  const parts: string[] = [];
  let streamError: string | undefined;

  const parser = createParser({
    onEvent: ({ data }) => {
      if (data === '[DONE]' || streamError !== undefined) {
        return;
      }
      const chunk = JSON.parse(data) as ChatCompletionChunk;
      if (chunk.error !== undefined) {
        streamError = getErrorMessage(chunk.error);
        return;
      }
      chunk.choices?.forEach(({ delta }) => {
        if (delta?.content) {
          parts.push(delta.content);
        }
      });
    },
  });

  for await (const data of stream) {
    parser.feed(data.toString());
  }

  if (streamError !== undefined) {
    // the model failed mid-request; a 5xx lets the client retry the page
    throw badGateway(`OCR failed: ${streamError}`);
  }

  return parts.join('');
};

const getStatusCode = (error: unknown): number | undefined => {
  if (typeof error !== 'object' || error === null) {
    return undefined;
  }
  const { statusCode, meta } = error as { statusCode?: number; meta?: { statusCode?: number } };
  return statusCode ?? meta?.statusCode;
};

const getEndpointMetadata = (endpoint: object): EndpointMetadata =>
  'metadata' in endpoint && typeof endpoint.metadata === 'object' && endpoint.metadata !== null
    ? (endpoint.metadata as EndpointMetadata)
    : {};

/**
 * Returns the chat completion endpoints that can OCR page images, the default model first.
 * These are tagged `ocr-only`; the default Jina OCR endpoint is included even without the tag.
 */
export const getOcrModels = async (esClient: ElasticsearchClient): Promise<OcrModel[]> => {
  let endpoints: InferenceInferenceEndpointInfo[];
  try {
    ({ endpoints } = await esClient.inference.get({ task_type: 'chat_completion' }));
  } catch (error) {
    if (getStatusCode(error) === 403) {
      return [];
    }
    throw error;
  }

  return endpoints
    .filter(
      (endpoint) =>
        endpoint.inference_id === OCR_INFERENCE_ID ||
        getEndpointMetadata(endpoint).heuristics?.properties?.includes(OCR_ONLY_PROPERTY)
    )
    .map((endpoint) => ({
      inferenceId: endpoint.inference_id,
      name: getEndpointMetadata(endpoint).display?.name ?? endpoint.inference_id,
    }))
    .sort((a, b) => {
      if (a.inferenceId === OCR_INFERENCE_ID || b.inferenceId === OCR_INFERENCE_ID) {
        return a.inferenceId === OCR_INFERENCE_ID ? -1 : 1;
      }
      return a.name.localeCompare(b.name);
    });
};

/** OCRs one base64-encoded PNG page image with the given OCR endpoint and returns its Markdown. */
export const ocrPageImage = async (
  esClient: ElasticsearchClient,
  image: string,
  inferenceId: string,
  signal?: AbortSignal
): Promise<string> => {
  validatePageImage(image);

  const ocrModels = await getOcrModels(esClient);
  if (!ocrModels.some((model) => model.inferenceId === inferenceId)) {
    throw badRequest(`${inferenceId} is not an available OCR model`);
  }

  const stream = await esClient.transport.request<Readable>(
    {
      method: 'POST',
      path: `/_inference/chat_completion/${encodeURIComponent(inferenceId)}/_stream`,
      querystring: { timeout: `${OCR_PAGE_TIMEOUT_MS / 1000}s` },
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
    },
    {
      asStream: true,
      requestTimeout: OCR_PAGE_TIMEOUT_MS,
      // asStream skips the transport's decompression, so ask for an uncompressed response
      headers: { 'accept-encoding': 'identity' },
      ...(signal ? { signal } : {}),
    }
  );

  return readChatCompletionStream(stream);
};
