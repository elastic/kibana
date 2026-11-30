/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EvidenceRound } from '@kbn/evals-plugin/server';
import { WIKI_ENTITY_TYPE_BUCKETS, WIKI_ENTITY_TYPES } from '../../../common/wiki';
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
  /** Index, in the round's steps, of the call that returned `content`. */
  stepIndex: number;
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

const STDOUT_MARKER = /stdout:\s*/i;
const STDERR_MARKER = /(?:^|\n)\s*stderr:/i;
const MISSING_FILE_RE = new RegExp(`([^\\s:'"]+\\.md): ${MISSING_FILE_MARKER}`, 'gi');

/** The part of a failed bash call's message that follows `stdout:`, up to `stderr:`. */
const stdoutInMessage = (message: string): string => {
  const marker = STDOUT_MARKER.exec(message);
  if (!marker) {
    return '';
  }
  const rest = message.slice(marker.index + marker[0].length);
  const stderrAt = rest.search(STDERR_MARKER);
  return stderrAt >= 0 ? rest.slice(0, stderrAt) : rest;
};

/** What a bash call printed: each result's `stdout`, or what its error message holds after `stdout:`. */
const printedOutput = (step: ToolStep): string =>
  (step.results ?? [])
    .map((result) => {
      const { data } = (result ?? {}) as { data?: unknown };
      if (typeof data === 'string') {
        return stdoutInMessage(data);
      }
      const { stdout, message } = (data ?? {}) as { stdout?: unknown; message?: unknown };
      return `${typeof stdout === 'string' ? stdout : ''}${
        typeof message === 'string' ? stdoutInMessage(message) : ''
      }`;
    })
    .join('\n');

const isBashFailureWithOutput = (step: ToolStep): boolean =>
  step.isError && step.toolId.endsWith('bash') && printedOutput(step).trim().length > 0;

/** The path under the workspace root that the item's file has, such as `services/checkout.md`. */
const fileSuffix = (kind: KnowledgeKind, id: string): string => {
  const slug = slugFromId(kind, id);
  if (kind === 'wiki') {
    const entityType = WIKI_ENTITY_TYPES.find((type) => id.startsWith(`wiki_${type}_`));
    return `${
      entityType ? `${WIKI_ENTITY_TYPE_BUCKETS[entityType]}/` : ''
    }${slug}.md`.toLowerCase();
  }
  return (kind === 'memory' ? `${slug}.md` : `decision_tree_${slug}.md`).toLowerCase();
};

const basename = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

/**
 * The paths the output reports missing. The ids of the files that call opened are the ones whose
 * file one of them names. A path given without a directory, as after a `cd`, names a file only
 * when no other opened file has that name.
 */
const missingIds = (
  text: string,
  opened: ReadonlyArray<{ kind: KnowledgeKind; id: string }>
): Set<string> => {
  const missingPaths = [...text.matchAll(MISSING_FILE_RE)].map(([, path]) => path.toLowerCase());
  const suffixes = opened.map(({ kind, id }) => fileSuffix(kind, id));
  return new Set(
    opened
      .filter(({ kind, id }, index) => {
        const suffix = suffixes[index];
        const sameName = suffixes.filter((other) => basename(other) === basename(suffix)).length;
        return missingPaths.some((path) =>
          path.includes('/')
            ? path === suffix || path.endsWith(`/${suffix}`)
            : path === basename(suffix) && sameName === 1
        );
      })
      .map(({ id }) => id)
  );
};

/**
 * The items a step opened. A bash command that exits non-zero can still have printed an item: in
 * `cat page.md | head; ls dir | grep nothing` the last `grep` fails the whole command, so a failed
 * step counts when it printed something. A command that exits zero can still have missed one: in
 * `grep x page.md | head` the `head` hides the exit code of a `grep` that reported the file
 * missing. Either way an item whose file the output reports missing does not count.
 */
const idsOpenedBy = (step: ToolStep): Record<KnowledgeKind, string[]> => {
  const { wikiIds, memoryIds, decisionTreeIds } = extractWorkspaceReads([
    isBashFailureWithOutput(step) ? { ...step, isError: false } : step,
  ]);
  const opened = [
    ...wikiIds.map((id) => ({ kind: 'wiki' as const, id })),
    ...memoryIds.map((id) => ({ kind: 'memory' as const, id })),
    ...decisionTreeIds.map((id) => ({ kind: 'decision_tree' as const, id })),
  ];
  const missing = missingIds(step.resultText ?? '', opened);
  const present = (ids: string[]): string[] => ids.filter((id) => !missing.has(id));
  return {
    wiki: present(wikiIds),
    memory: present(memoryIds),
    decision_tree: present(decisionTreeIds),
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

  for (const [stepIndex, step] of stepsFromRound(round.steps.map(toRawStep)).entries()) {
    if (step.kind !== 'tool') {
      continue;
    }
    const opened = idsOpenedBy(step);
    for (const kind of KINDS) {
      for (const id of opened[kind]) {
        const existing = reads[kind].get(id);
        if (!existing || (!existing.content && step.resultText)) {
          reads[kind].set(id, {
            id,
            slug: slugFromId(kind, id),
            content: step.resultText ?? '',
            stepIndex,
          });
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
