/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ToolCallWithResult, ToolResult } from '@kbn/agent-builder-common';
import { ToolResultType } from '@kbn/agent-builder-common';
import { isErrorResult } from '@kbn/agent-builder-common/tools';
import type { ToolRegistry } from '@kbn/agent-builder-server';
import type { ToolManager } from '@kbn/agent-builder-server/runner';
import { hasSizeLimitedResult } from '../../runner/utils/enforce_result_size_limit';

const SUMMARY_MARKER = '_summary';

export const isSummaryResult = (data: unknown): boolean => {
  return (
    typeof data === 'object' &&
    data !== null &&
    SUMMARY_MARKER in data &&
    (data as Record<string, unknown>)[SUMMARY_MARKER] === true
  );
};

export const areAllResultsCleaned = (results: ToolResult[]): boolean => {
  return results.every((result) => {
    if ('data' in result) {
      return isSummaryResult(result.data);
    }
    return false;
  });
};

export const markResultAsCleaned = (result: ToolResult): ToolResult => {
  if ('data' in result && typeof result.data === 'object' && result.data !== null) {
    const data = result.data as Record<string, unknown>;
    if (!isSummaryResult(data)) {
      return {
        ...result,
        data: {
          ...data,
          [SUMMARY_MARKER]: true,
        },
      } as ToolResult;
    }
  }
  return result;
};

export type ToolCallResultTransformer = (toolCall: ToolCallWithResult) => Promise<ToolResult[]>;

export interface ToolSummarizationDeps {
  toolManager: ToolManager;
  toolRegistry: ToolRegistry;
}

/** Errors are kept as they are, so the model still sees that the call failed. */
const summarizeSizeLimitedResults = (results: ToolResult[]): ToolResult[] | undefined => {
  if (results.some(isErrorResult)) {
    return undefined;
  }
  return results.map(({ tool_result_id }) => ({
    tool_result_id,
    type: ToolResultType.other,
    data: {
      summary:
        'This result was too large and only partly saved. If you need it, call the tool again with a narrower request.',
    },
  }));
};

export const tryToolSummarization = async (
  toolCall: ToolCallWithResult,
  toolManager: ToolManager,
  toolRegistry: ToolRegistry
): Promise<ToolResult[] | undefined> => {
  try {
    const summarizer =
      toolManager.getSummarizer(toolCall.tool_id) ??
      (await toolRegistry.get(toolCall.tool_id))?.summarizeToolReturn;
    if (!summarizer) {
      return undefined;
    }
    // A cut result lost the structure the tool's summarizer reads.
    if (hasSizeLimitedResult(toolCall.results)) {
      return summarizeSizeLimitedResults(toolCall.results);
    }
    return summarizer(toolCall) ?? undefined;
  } catch {
    return undefined;
  }
};

export const createSummarizationTransformer = ({
  toolManager,
  toolRegistry,
}: ToolSummarizationDeps): ToolCallResultTransformer => {
  return async (toolCall) => {
    if (toolCall.results.length === 0 || areAllResultsCleaned(toolCall.results)) {
      return toolCall.results;
    }
    const summarized = await tryToolSummarization(toolCall, toolManager, toolRegistry);
    return summarized ? summarized.map(markResultAsCleaned) : toolCall.results;
  };
};
