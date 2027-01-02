/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ErrorResult, ToolResult } from '@kbn/agent-builder-common';
import {
  isErrorResult,
  isNonInteractiveDeclinedResult,
  isOtherResult,
} from '@kbn/agent-builder-common/tools';
import {
  createErrorResult,
  createNonInteractiveDeclinedResult,
  createOtherResult,
} from '@kbn/agent-builder-server';
import { truncateBytes } from '@kbn/agent-builder-genai-utils/tools/utils/token_count';

/**
 * Hard ceiling on the total serialized byte size of a single tool call's result set.
 * Above this, the result is truncated to protect storage/memory: it would otherwise be
 * persisted in full into the conversation and execution documents. This is a fixed
 * infrastructure limit and is deliberately NOT per-tool tunable.
 */
export const MAX_TOOL_RESULT_BYTES = 200 * 1024;

const MAX_ERROR_MESSAGE_LENGTH = 1_000;

export interface SizeLimitedResults {
  /** The results to store: the input when it fits, otherwise a single truncated result. */
  results: ToolResult[];
  /** Serialized size of the results the tool returned, before any truncation. */
  originalBytes: number;
  truncated: boolean;
}

/**
 * Returns `results` unchanged when their combined serialized size is within the limit;
 * otherwise returns a single result carrying a truncation notice and the first
 * `MAX_TOOL_RESULT_BYTES` of the serialized results. That result is an `error` when all the
 * results were errors, so the call still counts as failed, and `other` otherwise.
 */
export const enforceResultSizeLimit = (results: ToolResult[]): SizeLimitedResults => {
  const stringified = JSON.stringify({ results });
  const originalBytes = Buffer.byteLength(stringified, 'utf8');
  if (originalBytes <= MAX_TOOL_RESULT_BYTES) {
    return { results, originalBytes, truncated: false };
  }
  const observedKb = Math.ceil(originalBytes / 1024);
  const limitKb = MAX_TOOL_RESULT_BYTES / 1024;
  const preview = truncateBytes(stringified, MAX_TOOL_RESULT_BYTES);
  const content = `[Tool result truncated: original size ~${observedKb} KB exceeded the ${limitKb} KB storage limit; showing the first ${limitKb} KB. To get the rest, call the tool again with a narrower request.]\n${preview}`;
  const truncatedData = { content, storage_truncated: true };
  const [firstResult] = results;
  return {
    results: [
      isErrorResult(firstResult) && results.every(isErrorResult)
        ? createTruncatedError(firstResult, truncatedData)
        : createOtherResult(truncatedData),
    ],
    originalBytes,
    truncated: true,
  };
};

/** Keeps what consumers read from an error: its message and its auto-declined marker. */
const createTruncatedError = (
  error: ErrorResult,
  metadata: Record<string, unknown>
): ErrorResult => {
  const { message: fullMessage } = error.data;
  const message =
    fullMessage.length > MAX_ERROR_MESSAGE_LENGTH
      ? `${fullMessage.slice(0, MAX_ERROR_MESSAGE_LENGTH)}...`
      : fullMessage;
  return isNonInteractiveDeclinedResult(error)
    ? createNonInteractiveDeclinedResult(message, metadata)
    : createErrorResult({ message, metadata });
};

/** Whether `results` were cut by {@link enforceResultSizeLimit}, so what is stored is partial. */
export const hasSizeLimitedResult = (results: ToolResult[]): boolean =>
  results.some((result) => {
    if (isErrorResult(result)) {
      return result.data.metadata?.storage_truncated === true;
    }
    return isOtherResult(result) && result.data.storage_truncated === true;
  });
