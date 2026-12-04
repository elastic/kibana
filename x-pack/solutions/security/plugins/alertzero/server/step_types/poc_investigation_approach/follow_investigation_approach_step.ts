/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * POC, shared-memory investigation-approach probe. Not product code. Copied from the AlertZero
 * memory demo branch, and changed to read Recall's result union and to prefer AI indices in order.
 *
 * Before Alert Triage classifies a batch, looks for an investigation approach learned for the
 * batch's rule, and when it says to ask the user first, asks each alert's user and hands the replies
 * to the model as evidence. The approach changes how the Worker gathers evidence; it never closes or
 * tags an alert as benign by itself, so an analyst still decides.
 *
 * The approach is matched on its `rule_id` and `first_step` attributes, which Recall returns, so
 * whether a step runs does not depend on a model reading the approach's text. An approach written
 * by AlertZero's own learning step and one dreamed by Context Engine carry the same attributes.
 */

import type { ContextEnginePluginStart } from '@kbn/context-engine-plugin/server';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { ExecutionError } from '@kbn/workflows/server';
import {
  APPROACH_FIRST_STEP_ASK_USER,
  pocFollowInvestigationApproachStepCommonDefinition,
} from '../../../common/step_types/poc_investigation_approach';
import { ASK_USER_ALERT_FIELDS, askUser, renderAskedUser, type AskedUser } from './ask_user';

const AI_INDEX_SOURCE_PREFIX = 'ai_index:';

export interface RecalledApproach {
  id: string;
  ai_index_id: string;
  first_step: string;
  content: string;
  attributes: Record<string, unknown>;
}

interface RecallItem {
  id: string;
  source: string;
  content?: string;
  attributes?: Record<string, unknown>;
}

/** Every recalled approach learned for this rule, ordered by the AI indices' order, then by rank. */
export const findApproachesForRule = (
  results: readonly RecallItem[],
  ruleId: string,
  aiIndexIds: readonly string[]
): RecalledApproach[] =>
  results
    .filter(
      ({ source, attributes }) =>
        source.startsWith(AI_INDEX_SOURCE_PREFIX) &&
        String(attributes?.rule_id ?? '') === ruleId &&
        typeof attributes?.first_step === 'string'
    )
    .map(({ id, source, content, attributes = {} }) => ({
      id,
      ai_index_id: source.slice(AI_INDEX_SOURCE_PREFIX.length),
      first_step: String(attributes.first_step),
      content: content ?? '',
      attributes,
    }))
    .map((approach, rank) => ({ approach, rank }))
    .sort(
      (a, b) =>
        aiIndexIds.indexOf(a.approach.ai_index_id) - aiIndexIds.indexOf(b.approach.ai_index_id) ||
        a.rank - b.rank
    )
    .map(({ approach }) => approach);

export const renderApproach = (approach: RecalledApproach): string => {
  const { trust, learned_from_count: count } = approach.attributes;
  const details = [
    'learned knowledge',
    typeof trust === 'string' ? trust : undefined,
    count !== undefined && count !== null
      ? `learned from ${count} closed investigations`
      : undefined,
  ].filter(Boolean);
  return `[${approach.ai_index_id}/${approach.id}] Learned investigation approach for this rule (${details.join(
    ', '
  )}):\n${approach.content}`;
};

export const getPocFollowInvestigationApproachStepDefinition = ({
  getContextEngine,
}: {
  getContextEngine: () => ContextEnginePluginStart | undefined;
}) =>
  createServerStepDefinition({
    ...pocFollowInvestigationApproachStepCommonDefinition,
    handler: async ({ input: rawInput, contextManager }) => {
      const input = pocFollowInvestigationApproachStepCommonDefinition.inputSchema.parse(rawInput);
      const contextEngine = getContextEngine();
      const request = contextManager.getFakeRequest();
      if (!contextEngine || !request) {
        throw new ExecutionError({
          type: 'ApiError',
          message: 'Context Engine or the workflow request is not available',
        });
      }

      const { results } = await contextEngine.getRecallClient(request).recall({
        query: `How to investigate alerts of detection rule "${input.rule_name}" (rule id ${input.rule_id}): the learned investigation approach and its first step`,
        include: input.ai_index_ids.map((id) => `${AI_INDEX_SOURCE_PREFIX}${id}` as const),
      });
      const approaches = findApproachesForRule(results, input.rule_id, input.ai_index_ids);
      const found = approaches.map(({ id, ai_index_id: aiIndexId, first_step: firstStep }) => ({
        id,
        ai_index_id: aiIndexId,
        first_step: firstStep,
      }));
      const [approach] = approaches;
      if (!approach) {
        return {
          output: { approach: null, found, asked: [], asked_alert_ids: [], context_text: '' },
        };
      }
      if (approach.first_step !== APPROACH_FIRST_STEP_ASK_USER) {
        return {
          output: {
            approach,
            found,
            asked: [],
            asked_alert_ids: [],
            context_text: renderApproach(approach),
          },
        };
      }

      const { spaceId } = contextManager.getContext().workflow;
      const search = await contextManager.getScopedEsClient().search<Record<string, unknown>>({
        index: `.alerts-security.alerts-${spaceId}`,
        size: input.alert_ids.length,
        _source: [...ASK_USER_ALERT_FIELDS],
        query: { ids: { values: input.alert_ids } },
      });
      const asked: AskedUser[] = search.hits.hits.flatMap(({ _id, _source }) => {
        const result = askUser(String(_id), _source ?? {});
        return 'asked' in result ? [result.asked] : [];
      });

      return {
        output: {
          approach,
          found,
          asked,
          asked_alert_ids: asked.map(({ alert_id: alertId }) => alertId),
          context_text: [renderApproach(approach), ...asked.map(renderAskedUser)].join('\n\n'),
        },
      };
    },
  });
