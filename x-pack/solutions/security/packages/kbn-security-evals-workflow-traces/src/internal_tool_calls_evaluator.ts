/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Evaluator } from '@kbn/evals';
import { isInternalTool } from '@kbn/agent-builder-common/tools';

/** The task-output fields both workflow suites fill from `readAgentToolCallsFromTraces`. */
interface ToolCallsOutput {
  toolCallIds?: string[];
  toolCallsUnavailable?: boolean;
}

export const INTERNAL_TOOL_CALLS_EVALUATOR_NAME = 'InternalToolCalls';

/**
 * Counts the agent's calls to tools Agent Builder adds on its own, outside the agent's tool
 * list: attachment, file, API, skill, memory and sub-agent tools (Agent Builder's
 * `isInternalTool`). A `tools: []` override does not remove them, so they show up in a tool-less
 * workflow agent's trajectory. `trajectory` still counts them; this score shows how much of a
 * trajectory miss they explain. N/A when traces are unavailable.
 */
export const createInternalToolCallsEvaluator = (): Evaluator => ({
  name: INTERNAL_TOOL_CALLS_EVALUATOR_NAME,
  kind: 'CODE',
  direction: 'minimize',
  evaluate: async ({ output }) => {
    const { toolCallIds = [], toolCallsUnavailable } = (output ?? {}) as ToolCallsOutput;
    if (toolCallsUnavailable) {
      return {
        score: null,
        label: 'N/A',
        explanation: 'Workflow trace unavailable — skipping internal-tool count.',
      };
    }

    const internalCalls = toolCallIds.filter(isInternalTool);
    return {
      score: internalCalls.length,
      label: internalCalls.length === 0 ? 'none' : 'called',
      explanation:
        internalCalls.length === 0
          ? null
          : `${internalCalls.length} internal-tool call(s): ${internalCalls.join(', ')}`,
    };
  },
});
