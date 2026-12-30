/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isExcludedFromFilestore } from '@kbn/agent-builder-common/tools';
import {
  serializeToolResults,
  type BuildToolContentParams,
} from '@kbn/agent-builder-genai-utils/langchain';
import {
  estimateTokens,
  truncateTokens,
} from '@kbn/agent-builder-genai-utils/tools/utils/token_count';
import {
  getResultFileName,
  getToolCallDirPath,
  getToolCallEntryAbsolutePath,
} from '../../runner/store/volumes/tool_results/utils';
import { hasSizeLimitedResult } from '../../runner/utils/enforce_result_size_limit';

/**
 * Default per-tool-call token budget, used when no explicit value has been
 * configured on the ToolManager and the tool defines no `maxResultTokens` override.
 */
export const DEFAULT_MAX_TOOL_RESULT_TOKENS = 20_000;

/**
 * Builds the LLM-facing `content` string for a tool call's results, applying a hard
 * token-count safeguard. When the rendered content exceeds `maxTokens`, return a
 * preview and a pointer to the original data if it is available in `resultStore`.
 *
 * `maxTokens` is a required param, not read from a module-level constant — this
 * function is budget-agnostic on purpose so a future context-window-derived value
 * needs no signature change here.
 */
export const buildGuardedToolContent = ({
  results,
  toolId,
  toolCallId,
  maxTokens,
}: BuildToolContentParams & { maxTokens: number }): string => {
  const content = serializeToolResults(results);

  const totalTokens = estimateTokens(content);
  if (totalTokens <= maxTokens) {
    return content;
  }

  const preview = truncateTokens(content, maxTokens);
  const recovery = getRecoveryInstructions({ toolId, toolCallId, results });
  const message = `Output too large (~${totalTokens} tokens). ${recovery}\nPreview (first ${maxTokens} tokens):\n${preview}`;

  return JSON.stringify({ content: message });
};

const getRecoveryInstructions = ({
  toolId,
  toolCallId,
  results,
}: BuildToolContentParams): string => {
  if (isExcludedFromFilestore(toolId)) {
    return 'The full result is not recoverable.';
  }

  const dirPath = getToolCallDirPath({ toolId, toolCallId });

  if (results.length === 1) {
    const filePath = getToolCallEntryAbsolutePath(`${dirPath}/${getResultFileName(results[0])}`);
    if (hasSizeLimitedResult(results)) {
      return `Only the first part of the result was saved, because it exceeded the storage limit. It is in the virtual filesystem at ${filePath} — use the \`read_file\` tool on that path to access it. To get the rest, call the tool again with a narrower request.`;
    }
    return `The full, untruncated result was saved to the virtual filesystem at ${filePath} — use the \`read_file\` tool on that path to access it.`;
  }

  return `The full, untruncated results were saved to the virtual filesystem under ${getToolCallEntryAbsolutePath(
    dirPath
  )} — use the \`list_files\` tool on that directory and \`read_file\` on the result file(s) to recover it.`;
};
