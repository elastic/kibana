/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EvidenceRound } from '@kbn/evals-plugin/server';
import { WIKI_ENTITY_TYPES } from '../../../common/wiki';
import {
  stepsFromRound,
  type InvestigationTranscriptStep,
  type RawRoundResult,
  type RawRoundStep,
} from '../../investigation_round/round_loader';
import { extractWorkspaceReads } from '../../investigation_round/workspace_reads';
import { slugFromMemoryId } from '../../memory/page_store';

export type KnowledgeKind = 'wiki' | 'memory' | 'decision_tree';

export interface KnowledgeRead {
  /** Canonical id: `wiki_<entityType>_<slug>`, `memory_<slug>` or `symptom:<slug>`. */
  id: string;
  /** The item's slug, without the id prefix. */
  slug: string;
  /** What the opening tool call returned; empty when the result carried no text. */
  content: string;
}

export type KnowledgeReads = Record<KnowledgeKind, KnowledgeRead[]>;

const KINDS: readonly KnowledgeKind[] = ['wiki', 'memory', 'decision_tree'];
const DECISION_TREE_ID_PREFIX = 'symptom:';
const MISSING_FILE_MARKER = 'no such file or directory';

const toRawStep = ({
  tool_call_id: toolCallId,
  tool_id: toolId,
  arguments: args,
  result,
}: EvidenceRound['steps'][number]): RawRoundStep => ({
  type: 'tool_call',
  tool_id: toolId ?? 'unknown_tool',
  ...(toolCallId ? { tool_call_id: toolCallId } : {}),
  params: args && typeof args === 'object' ? (args as Record<string, unknown>) : {},
  ...(result !== undefined
    ? {
        results: (Array.isArray(result)
          ? result
          : [{ type: 'other', data: result }]) as RawRoundResult[],
      }
    : {}),
});

const wikiSlugFromId = (id: string): string => {
  const entityType = [...WIKI_ENTITY_TYPES]
    .sort((a, b) => b.length - a.length)
    .find((type) => id.startsWith(`wiki_${type}_`));
  return entityType ? id.slice(`wiki_${entityType}_`.length) : id;
};

const slugFromId = (kind: KnowledgeKind, id: string): string => {
  if (kind === 'wiki') {
    return wikiSlugFromId(id);
  }
  if (kind === 'memory') {
    return slugFromMemoryId(id);
  }
  return id.startsWith(DECISION_TREE_ID_PREFIX) ? id.slice(DECISION_TREE_ID_PREFIX.length) : id;
};

type ToolStep = Extract<InvestigationTranscriptStep, { kind: 'tool' }>;

const isBashFailureWithOutput = (step: ToolStep): boolean =>
  step.isError && step.toolId.endsWith('bash') && (step.resultText ?? '').trim().length > 0;

/**
 * The items a step opened. A bash command that exits non-zero can still have printed an item: in
 * `cat page.md | head; ls dir | grep nothing` the last `grep` fails the whole command, so a failed
 * step with output counts. A command that exits zero can still have missed one: in
 * `grep x page.md | head` the `head` hides the exit code of a `grep` that reported the file
 * missing. Either way an item whose file the output reports missing does not count.
 */
const idsOpenedBy = (step: ToolStep): Record<KnowledgeKind, string[]> => {
  const { wikiIds, memoryIds, decisionTreeIds } = extractWorkspaceReads([
    isBashFailureWithOutput(step) ? { ...step, isError: false } : step,
  ]);
  const text = (step.resultText ?? '').toLowerCase();
  const notMissing = (kind: KnowledgeKind, id: string): boolean =>
    !text.includes(`${slugFromId(kind, id).toLowerCase()}.md: ${MISSING_FILE_MARKER}`);
  return {
    wiki: wikiIds.filter((id) => notMissing('wiki', id)),
    memory: memoryIds.filter((id) => notMissing('memory', id)),
    decision_tree: decisionTreeIds.filter((id) => notMissing('decision_tree', id)),
  };
};

/**
 * The distinct Wiki pages, Semantic Memories and Decision Trees the investigator opened, with the
 * content each one returned. Index files, write-only calls and files the output reports missing
 * don't count; a bash call that failed only after it printed an item does.
 */
export const collectKnowledgeReads = (round: EvidenceRound): KnowledgeReads => {
  const reads: Record<KnowledgeKind, Map<string, KnowledgeRead>> = {
    wiki: new Map(),
    memory: new Map(),
    decision_tree: new Map(),
  };

  for (const step of stepsFromRound(round.steps.map(toRawStep))) {
    if (step.kind !== 'tool') {
      continue;
    }
    const opened = idsOpenedBy(step);
    for (const kind of KINDS) {
      for (const id of opened[kind]) {
        const existing = reads[kind].get(id);
        if (!existing || (!existing.content && step.resultText)) {
          reads[kind].set(id, { id, slug: slugFromId(kind, id), content: step.resultText ?? '' });
        }
      }
    }
  }

  return {
    wiki: [...reads.wiki.values()],
    memory: [...reads.memory.values()],
    decision_tree: [...reads.decision_tree.values()],
  };
};
