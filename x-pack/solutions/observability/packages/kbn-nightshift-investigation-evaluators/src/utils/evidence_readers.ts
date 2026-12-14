/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EvidenceRound } from '@kbn/evals-plugin/server';
import type { AgentText } from '../online/tool_call_health/agent_text';

export type KnowledgeKind = 'wiki' | 'memory' | 'decision_tree';

export interface KnowledgeEvidenceReader {
  collectKnowledgeReads: (
    round: EvidenceRound
  ) => Record<KnowledgeKind, ReadonlyArray<{ id: string }>>;
}

export interface InvestigationEvidenceReaders extends KnowledgeEvidenceReader {
  agentText: readonly AgentText[];
  isEvidenceToolCall: (
    toolId: string | undefined,
    args: Record<string, unknown> | undefined
  ) => boolean;
}
