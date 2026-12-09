/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * POC, shared-memory reuse, correction and recent memory probes. Not product code.
 *
 * Recall has no workflow step or tool a Worker can call, and it does not follow relationships. This
 * step does both for one run: it recalls as the run's own identity (a Worker's service account), then
 * reads each item a recalled fact is `about`, through the same caller-scoped AI index reads, so the
 * lifecycle filters that hide deleted or expired knowledge apply to both reads. Each item's
 * attributes go to the agent with its content: a marker such as `contested_by` lives only there.
 *
 * With `recent_memory_of`, it also reads that identity's session memory, which dreaming may not
 * have learned from yet, in a Recall call of its own: Recall reads one identity's session memory per
 * call, and a failed read of it must not hide the learned knowledge. Each recent memory is labelled
 * by the store it came from, and a learned item that cites one says so, because the two are then one
 * source read twice.
 */

import type { ContextEnginePluginStart } from '@kbn/context-engine-plugin/server';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { ExecutionError } from '@kbn/workflows/server';
import { pocRecallLearnedKnowledgeStepCommonDefinition } from '../../../common/step_types/poc_recall_learned_knowledge';

const MAX_CONTENT_LENGTH = 6000;
const AI_INDEX_SOURCE_PREFIX = 'ai_index:';
const SESSION_MEMORY_SOURCE = 'session_memory';
const SESSION_MEMORY_URI_PREFIX = 'session-memory://';
const RELATIONSHIP_ID_PREFIX = 'relationship-';
// The content already renders the access patterns these attributes hold.
const UNRENDERED_ATTRIBUTES = new Set(['access_patterns', 'esql']);

type RecallResult = Awaited<
  ReturnType<ReturnType<ContextEnginePluginStart['getRecallClient']>['recall']>
>['results'][number];
type AiIndexRecallResult = Extract<RecallResult, { source: `ai_index:${string}` }>;
type KnowledgeAttributes = NonNullable<AiIndexRecallResult['attributes']>;

interface KnowledgeItem {
  id: string;
  ai_index_id: string;
  content: string;
  attributes?: KnowledgeAttributes;
}

interface RecalledItem extends KnowledgeItem {
  learned_from_recent?: string[];
}

interface LinkedItem extends KnowledgeItem {
  about_of: string[];
}

interface RecentMemory {
  id: string;
  user_id: string;
  session_id: string;
  date?: string;
  content: string;
  attributes?: KnowledgeAttributes;
}

const esqlString = (value: string): string => JSON.stringify(value);

const toRows = ({
  columns,
  values,
}: {
  columns: Array<{ name: string }>;
  values: unknown[][];
}): Array<Record<string, unknown>> =>
  values.map((row) => Object.fromEntries(columns.map(({ name }, i) => [name, row[i]])));

const isAttributes = (value: unknown): value is KnowledgeAttributes =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const renderedAttributes = (attributes: KnowledgeAttributes | undefined): string[] => {
  const shown = Object.entries(attributes ?? {}).filter(([key]) => !UNRENDERED_ATTRIBUTES.has(key));
  return shown.length > 0 ? [`Attributes: ${JSON.stringify(Object.fromEntries(shown))}`] : [];
};

const render = (item: KnowledgeItem, note?: string): string =>
  [
    `[${item.ai_index_id}/${item.id}]${note ? ` ${note}` : ''}`,
    ...renderedAttributes(item.attributes),
    item.content.slice(0, MAX_CONTENT_LENGTH),
  ].join('\n');

const recentRef = (id: string): string => `[${SESSION_MEMORY_SOURCE}/${id}]`;

const learnedFromNote = (ids: readonly string[] | undefined): string | undefined =>
  ids && ids.length > 0
    ? `(learned from recent memory ${ids.map(recentRef).join(', ')}: the same source, not a second one)`
    : undefined;

const renderRecent = (memory: RecentMemory, learnedInto: readonly string[]): string =>
  [
    `${recentRef(memory.id)} Recent memory of ${memory.user_id}, written ${
      memory.date ?? 'at an unknown time'
    } in session ${memory.session_id}. One record of one event, as its writer wrote it: not learned knowledge, and not compared with other evidence.${
      learnedInto.length > 0 ? ` Learned knowledge above cites it: ${learnedInto.join(', ')}.` : ''
    }`,
    ...renderedAttributes(memory.attributes),
    memory.content.slice(0, MAX_CONTENT_LENGTH),
  ].join('\n');

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const getPocRecallLearnedKnowledgeStepDefinition = ({
  getContextEngine,
}: {
  getContextEngine: () => ContextEnginePluginStart | undefined;
}) =>
  createServerStepDefinition({
    ...pocRecallLearnedKnowledgeStepCommonDefinition,
    handler: async ({ input: rawInput, contextManager }) => {
      const input = pocRecallLearnedKnowledgeStepCommonDefinition.inputSchema.parse(rawInput);
      const contextEngine = getContextEngine();
      const request = contextManager.getFakeRequest();
      if (!contextEngine || !request) {
        throw new ExecutionError({
          type: 'ApiError',
          message: 'Context Engine or the workflow request is not available',
        });
      }
      const { spaceId } = contextManager.getContext().workflow;

      const recallClient = contextEngine.getRecallClient(request);
      const { results } = await recallClient.recall({
        query: input.query,
        include: input.ai_index_ids.map((id) => `${AI_INDEX_SOURCE_PREFIX}${id}` as const),
      });
      const recalled: RecalledItem[] = results
        .filter((result): result is AiIndexRecallResult =>
          result.source.startsWith(AI_INDEX_SOURCE_PREFIX)
        )
        .map(({ id, source, content, attributes }) => ({
          id,
          ai_index_id: source.slice(AI_INDEX_SOURCE_PREFIX.length),
          content,
          ...(attributes !== undefined && { attributes }),
        }));

      const recent: RecentMemory[] = [];
      let recentError: string | undefined;
      const { recent_memory_of: recentMemoryOf } = input;
      if (recentMemoryOf !== undefined) {
        try {
          const { results: memories } = await recallClient.recall({
            query: input.query,
            userId: recentMemoryOf,
            include: [SESSION_MEMORY_SOURCE],
          });
          for (const memory of memories) {
            if (memory.source !== SESSION_MEMORY_SOURCE) continue;
            const { id, session_id: sessionId, date, content, attributes } = memory;
            recent.push({
              id,
              user_id: recentMemoryOf,
              session_id: sessionId,
              date,
              content,
              ...(attributes !== undefined && { attributes }),
            });
          }
        } catch (error) {
          recentError = errorMessage(error);
        }
      }

      const reader = contextEngine.getAiIndexDataReadService({
        esClient: contextManager.getScopedEsClient(),
        request,
      });
      const aiIndexService = contextEngine.getAiIndexService();
      const recalledAiIndexIds = [...new Set(recalled.map(({ ai_index_id: id }) => id))];

      if (recent.length > 0) {
        const recentUris = new Map(
          recent.map(({ id }) => [`${SESSION_MEMORY_URI_PREFIX}${id}`, id])
        );
        for (const aiIndexId of recalledAiIndexIds) {
          const items = recalled.filter(
            ({ ai_index_id: id, id: kiId }) =>
              id === aiIndexId && !kiId.startsWith(RELATIONSHIP_ID_PREFIX)
          );
          if (items.length === 0) continue;
          const { dest } = await aiIndexService.get(aiIndexId, spaceId);
          const cited = await reader.query({
            query: [
              `FROM ${dest.value}`,
              `| WHERE id IN (${items.map(({ id }) => esqlString(id)).join(', ')})`,
              '| KEEP id, references.uri',
              '| LIMIT 100',
            ].join('\n'),
          });
          for (const { id, 'references.uri': uris } of toRows(cited)) {
            const item = items.find(({ id: kiId }) => kiId === id);
            const memoryIds = [uris]
              .flat()
              .flatMap((uri) => (typeof uri === 'string' ? (recentUris.get(uri) ?? []) : []));
            if (item && memoryIds.length > 0) item.learned_from_recent = memoryIds;
          }
        }
      }

      const linked: LinkedItem[] = [];
      if (input.follow_about) {
        const recalledIds = new Set(recalled.map(({ id }) => id));

        for (const aiIndexId of recalledAiIndexIds) {
          const facts = recalled
            .filter(({ ai_index_id: id, id: kiId }) => id === aiIndexId && kiId.startsWith('fact-'))
            .map(({ id }) => id);
          if (facts.length === 0) continue;
          const { dest } = await aiIndexService.get(aiIndexId, spaceId);

          const relationships = await reader.query({
            query: [
              `FROM ${dest.value}`,
              '| WHERE type == "memory.relationship"',
              '| MV_EXPAND references.uri',
              `| WHERE references.uri IN (${facts.map((id) => esqlString(`ki://${id}`)).join(', ')})`,
              '| KEEP attributes',
              '| LIMIT 100',
            ].join('\n'),
          });
          const aboutOf = new Map<string, Set<string>>();
          for (const { attributes } of toRows(relationships)) {
            const key = (attributes as Record<string, unknown> | null)?.['memory.key'];
            if (typeof key !== 'string') continue;
            const [from, relation, to] = key.split('|');
            if (relation !== 'about' || !facts.includes(from) || recalledIds.has(to)) continue;
            aboutOf.set(to, (aboutOf.get(to) ?? new Set()).add(from));
          }
          if (aboutOf.size === 0) continue;

          const targets = await reader.query({
            query: [
              `FROM ${dest.value}`,
              `| WHERE id IN (${[...aboutOf.keys()].map(esqlString).join(', ')})`,
              '| KEEP id, content, attributes',
              '| LIMIT 50',
            ].join('\n'),
          });
          for (const { id, content, attributes } of toRows(targets)) {
            if (typeof id !== 'string' || typeof content !== 'string') continue;
            linked.push({
              id,
              ai_index_id: aiIndexId,
              content,
              ...(isAttributes(attributes) && { attributes }),
              about_of: [...(aboutOf.get(id) ?? [])],
            });
          }
        }
      }

      const text = [
        ...recalled
          .filter(({ id }) => !id.startsWith(RELATIONSHIP_ID_PREFIX))
          .map((item) => render(item, learnedFromNote(item.learned_from_recent))),
        ...linked.map((item) => render(item, `(what ${item.about_of.join(', ')} is about)`)),
      ].join('\n\n');

      const recentText = recent
        .map((memory) =>
          renderRecent(
            memory,
            recalled
              .filter(({ learned_from_recent: ids }) => ids?.includes(memory.id))
              .map(({ ai_index_id: aiIndexId, id }) => `[${aiIndexId}/${id}]`)
          )
        )
        .join('\n\n');

      return {
        output: {
          recalled,
          linked,
          text,
          recent,
          ...(recentError !== undefined && { recent_error: recentError }),
          recent_text: recentText,
        },
      };
    },
  });
