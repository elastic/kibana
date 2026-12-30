/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolResultType } from '@kbn/agent-builder-common';
import type { ToolResult } from '@kbn/agent-builder-common';
import { createOtherResult } from '@kbn/agent-builder-server';
import { truncateBytes } from '@kbn/agent-builder-genai-utils/tools/utils/token_count';

/**
 * Hard ceiling on the total serialized byte size of a single tool call's result set.
 * Above this, the result is truncated to protect storage/memory: it would otherwise be
 * persisted in full into the conversation and execution documents. This is a fixed
 * infrastructure limit and is deliberately NOT per-tool tunable.
 */
export const MAX_TOOL_RESULT_BYTES = 128 * 1024;

export interface SizeLimitedResults {
  /** The results to store: the input when it fits, otherwise a single truncated `other` result. */
  results: ToolResult[];
  /** Serialized size of the results the tool returned, before any truncation. */
  originalBytes: number;
  truncated: boolean;
}

/**
 * Returns `results` unchanged when their combined serialized size is within the limit;
 * otherwise returns a single `other` result carrying a truncation notice and the first
 * `MAX_TOOL_RESULT_BYTES` of the serialized results. Pure function.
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
  const content = `[Tool result truncated: original size ~${observedKb} KB exceeded the ${limitKb} KB storage limit; showing the first ${limitKb} KB.]\n${preview}`;
  return {
    results: [createOtherResult({ content, storage_truncated: true })],
    originalBytes,
    truncated: true,
  };
};

/** Whether `results` were cut by {@link enforceResultSizeLimit}, so what is stored is partial. */
export const hasSizeLimitedResult = (results: ToolResult[]): boolean =>
  results.some(
    ({ type, data }) =>
      type === ToolResultType.other &&
      (data as { storage_truncated?: boolean }).storage_truncated === true
  );
