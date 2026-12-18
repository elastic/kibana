/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import pLimit from 'p-limit';
import type { Logger } from '@kbn/logging';
import {
  SELF_AGENT_ID,
  type AgentApprovals,
  type AgentConfiguration,
  type SubagentMode,
} from '@kbn/agent-builder-common';

export interface ResolvedSubagent {
  /** real ID or SELF_AGENT_ID */
  id: string;
  description: string;
  inferenceFeatureId?: string;
  approvals?: AgentApprovals;
  /** The only mode the sub-agent runs in, from its agent type. Unset, the caller picks. */
  requiredMode?: SubagentMode;
}

const SELF_DESCRIPTION = 'This agent (self-fork).';
const NO_DESCRIPTION = '(no description)';
const CONCURRENCY = 5;

/**
 * Minimal shape needed from the agent registry
 */
export interface SubagentRegistryLookup {
  get: (id: string) => Promise<
    | {
        description?: string;
        type?: string;
        configuration?: Pick<AgentConfiguration, 'inference_feature_id' | 'approvals'>;
      }
    | undefined
  >;
}

/**
 * Resolves a persisted `configuration.subagent_ids` list against the current
 * user's access:
 *   - `_self` passes through untouched with a fixed description; no registry
 *     lookup is performed for it.
 *   - Real ids are fetched via `agentRegistry.get(id)` in parallel with
 *     bounded concurrency, and carry the agent's stored auto-approval
 *     defaults. Ids that don't exist, are denied by access
 *     control, or fail to deserialize are silently dropped (a debug log is
 *     emitted). This mirrors how the UI hides agents the current user
 *     cannot see, and avoids leaking existence of hidden agents into the
 *     LLM's tool schema.
 *   - Persisted order is preserved (with duplicates deduped defensively).
 */
export const resolveAllowedSubagents = async ({
  configuredIds,
  agentRegistry,
  getAgentTypeSubagentMode,
  logger,
}: {
  configuredIds: string[];
  agentRegistry: SubagentRegistryLookup;
  getAgentTypeSubagentMode?: (agentType: string) => SubagentMode | undefined;
  logger?: Logger;
}): Promise<ResolvedSubagent[]> => {
  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const id of configuredIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    deduped.push(id);
  }
  if (deduped.length === 0) {
    return [];
  }

  const limit = pLimit(CONCURRENCY);

  const results = await Promise.all(
    deduped.map((id) =>
      limit(async (): Promise<ResolvedSubagent | undefined> => {
        if (id === SELF_AGENT_ID) {
          return { id: SELF_AGENT_ID, description: SELF_DESCRIPTION };
        }
        try {
          const def = await agentRegistry.get(id);
          if (!def) {
            logger?.debug(`resolveAllowedSubagents: dropping "${id}" (not found)`);
            return undefined;
          }
          const inferenceFeatureId = def.configuration?.inference_feature_id;
          const approvals = def.configuration?.approvals;
          const requiredMode = def.type ? getAgentTypeSubagentMode?.(def.type) : undefined;
          return {
            id,
            description: def.description ?? NO_DESCRIPTION,
            ...(inferenceFeatureId !== undefined ? { inferenceFeatureId } : {}),
            ...(approvals ? { approvals } : {}),
            ...(requiredMode ? { requiredMode } : {}),
          };
        } catch (err) {
          logger?.debug(
            `resolveAllowedSubagents: dropping "${id}" (${
              err instanceof Error ? err.message : String(err)
            })`
          );
          return undefined;
        }
      })
    )
  );

  return results.filter((r): r is ResolvedSubagent => r !== undefined);
};
