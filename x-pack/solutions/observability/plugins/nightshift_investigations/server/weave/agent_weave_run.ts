/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import type { LearnedIn } from '../../common/learned_in';
import type { WeaveCounts } from '../../common/ownership';
import {
  applyAgentWeaveProposals,
  collectAgentWeaveCandidates,
  type AgentWeaveCandidate,
  type AgentWeavePropose,
  type AgentWeaveProposal,
} from './agent_weave';
import { EMPTY_WEAVE_COUNTS, WEAVE_TIMEOUT_MS } from './weave';

export interface AgentWeaveClient {
  listAgentWeaveCandidates(request: KibanaRequest): Promise<AgentWeaveCandidate[]>;
  applyAgentWeave(
    request: KibanaRequest,
    proposals: AgentWeaveProposal[],
    options?: { learnedIn?: LearnedIn }
  ): Promise<WeaveCounts>;
}

const within = <T>(promise: Promise<T>, ms: number, what: string): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${what} took longer than ${ms} ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
};

/**
 * Second weave pass after deterministic exact linking: an agent proposes Same as? / safe merges
 * for leftover cross-source pairs. Errors and timeouts are logged and swallowed so the scan still
 * succeeds. Without a proposer, this is a no-op.
 */
export const runAgentWeave = async ({
  ownership,
  request,
  propose,
  learnedIn,
  logger,
  timeoutMs = WEAVE_TIMEOUT_MS,
}: {
  ownership: Partial<AgentWeaveClient>;
  request: KibanaRequest;
  propose?: AgentWeavePropose;
  learnedIn?: LearnedIn;
  logger?: Pick<Logger, 'warn' | 'debug'>;
  timeoutMs?: number;
}): Promise<WeaveCounts | undefined> => {
  if (!propose) {
    return undefined;
  }
  try {
    if (!ownership.listAgentWeaveCandidates || !ownership.applyAgentWeave) {
      throw new Error('this ownership client cannot run agent weave');
    }
    const candidates = await within(
      ownership.listAgentWeaveCandidates(request),
      timeoutMs,
      'Listing weave candidates'
    );
    if (candidates.length === 0) {
      return { ...EMPTY_WEAVE_COUNTS };
    }
    const proposals = await within(propose(candidates), timeoutMs, 'Agent weave');
    if (!proposals.length) {
      return { ...EMPTY_WEAVE_COUNTS };
    }
    return await within(
      ownership.applyAgentWeave(request, proposals, { learnedIn }),
      timeoutMs,
      'Applying agent weave'
    );
  } catch (error) {
    logger?.warn(
      `Could not run agent-assisted linking after the scan: ${(error as Error).message}`
    );
    return undefined;
  }
};

/** Pure helpers re-exported for tests that do not go through the client. */
export { applyAgentWeaveProposals, collectAgentWeaveCandidates };
