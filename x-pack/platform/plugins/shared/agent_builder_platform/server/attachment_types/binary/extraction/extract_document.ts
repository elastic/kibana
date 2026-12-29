/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isAgentBuilderError } from '@kbn/agent-builder-common';
import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import {
  ElasticGenAIAttributes,
  GenAISemanticConventions,
  withActiveInferenceSpan,
} from '@kbn/inference-tracing';
import type { Logger } from '@kbn/logging';
import { DOCUMENT_EXTRACTION_TASK_TYPE, DOCUMENT_EXTRACTION_TIMEOUT_MS } from './constants';
import { binaryErrors } from '../errors';

interface DocumentExtractionResponse {
  document_extraction?: Array<{ content?: string; format?: string }>;
}

const getErrorDetails = (error: unknown): string => {
  if (error instanceof Error) {
    const body = (error as { meta?: { body?: unknown } }).meta?.body;
    return body ? `${error.message} ${JSON.stringify(body)}` : error.message;
  }
  return String(error);
};

/**
 * Reads a PDF with the ES document extraction endpoint and returns markdown.
 * Stops when `signal` fires or the time budget is used up.
 */
export const extractDocument = ({
  esClient,
  endpointId,
  pdf,
  fileId,
  signal,
  logger,
}: {
  esClient: ElasticsearchClient;
  endpointId: string;
  pdf: Buffer;
  fileId: string;
  signal?: AbortSignal;
  logger: Logger;
}): Promise<string> =>
  withActiveInferenceSpan(
    'document_extraction',
    {
      attributes: {
        [ElasticGenAIAttributes.InferenceSpanKind]: 'CHAIN',
        [GenAISemanticConventions.GenAIRequestModel]: endpointId,
        'document.file_id': fileId,
        'document.size_bytes': pdf.length,
        'document.mime_type': 'application/pdf',
      },
    },
    async () => {
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, DOCUMENT_EXTRACTION_TIMEOUT_MS);
      const abortOnCallerAbort = () => controller.abort();
      if (signal?.aborted) {
        controller.abort();
      }
      signal?.addEventListener('abort', abortOnCallerAbort, { once: true });

      try {
        controller.signal.throwIfAborted();
        const response = await esClient.transport.request<DocumentExtractionResponse>(
          {
            method: 'POST',
            path: `/_inference/${DOCUMENT_EXTRACTION_TASK_TYPE}/${encodeURIComponent(endpointId)}`,
            querystring: { timeout: `${DOCUMENT_EXTRACTION_TIMEOUT_MS / 1000}s` },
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
          },
          { signal: controller.signal, requestTimeout: DOCUMENT_EXTRACTION_TIMEOUT_MS }
        );

        const content = response.document_extraction?.[0]?.content;
        if (content === undefined) {
          logger.error('The document extraction response has no content.');
          throw binaryErrors.extractionFailed();
        }
        // The read worked but found no text, for example in a scanned PDF.
        if (content.trim() === '') throw binaryErrors.noText();
        return content;
      } catch (error) {
        if (timedOut || (error as Error).name === 'TimeoutError') throw binaryErrors.timeout();
        if (signal?.aborted || isAgentBuilderError(error)) throw error;
        logger.error(`Document extraction failed for the PDF: ${getErrorDetails(error)}`);
        throw binaryErrors.extractionFailed();
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abortOnCallerAbort);
      }
    }
  );
