/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * POC, shared-memory reuse and correction probe. Not product code.
 *
 * Recall has no workflow step or tool a Worker can call, and it does not follow relationships. This
 * step does both for one run: it recalls as the run's own identity (a Worker's service account), then
 * reads each item a recalled fact is `about`, through the same caller-scoped AI index reads, so the
 * lifecycle filters that hide deleted or expired knowledge apply to both reads.
 */

import type { ContextEnginePluginStart } from '@kbn/context-engine-plugin/server';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { ExecutionError } from '@kbn/workflows/server';
import { pocRecallLearnedKnowledgeStepCommonDefinition } from '../../../common/step_types/poc_recall_learned_knowledge';

const MAX_CONTENT_LENGTH = 6000;
const AI_INDEX_SOURCE_PREFIX = 'ai_index:';
const RELATIONSHIP_ID_PREFIX = 'relationship-';

interface KnowledgeItem {
  id: string;
  ai_index_id: string;
  content: string;
}

interface LinkedItem extends KnowledgeItem {
  about_of: string[];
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

const render = (item: KnowledgeItem, note?: string): string =>
  [
    `[${item.ai_index_id}/${item.id}]${note ? ` ${note}` : ''}`,
    item.content.slice(0, MAX_CONTENT_LENGTH),
  ].join('\n');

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

      const { results } = await contextEngine.getRecallClient(request).recall({
        query: input.query,
        include: input.ai_index_ids.map((id) => `${AI_INDEX_SOURCE_PREFIX}${id}` as const),
      });
      const recalled: KnowledgeItem[] = results.map(({ id, source, content }) => ({
        id,
        ai_index_id: source.slice(AI_INDEX_SOURCE_PREFIX.length),
        content,
      }));

      const linked: LinkedItem[] = [];
      if (input.follow_about) {
        const reader = contextEngine.getAiIndexDataReadService({
          esClient: contextManager.getScopedEsClient(),
          request,
        });
        const aiIndexService = contextEngine.getAiIndexService();
        const recalledIds = new Set(recalled.map(({ id }) => id));

        for (const aiIndexId of new Set(recalled.map(({ ai_index_id: id }) => id))) {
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
              '| KEEP id, content',
              '| LIMIT 50',
            ].join('\n'),
          });
          for (const { id, content } of toRows(targets)) {
            if (typeof id !== 'string' || typeof content !== 'string') continue;
            linked.push({
              id,
              ai_index_id: aiIndexId,
              content,
              about_of: [...(aboutOf.get(id) ?? [])],
            });
          }
        }
      }

      const text = [
        ...recalled
          .filter(({ id }) => !id.startsWith(RELATIONSHIP_ID_PREFIX))
          .map((item) => render(item)),
        ...linked.map((item) => render(item, `(what ${item.about_of.join(', ')} is about)`)),
      ].join('\n\n');

      return { output: { recalled, linked, text } };
    },
  });
