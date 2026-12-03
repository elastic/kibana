/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * POC, AlertZero memory demo. Not product code.
 *
 * Before Alert Triage classifies a batch, looks for an investigation approach learned for the
 * batch's rule, and when it says to ask the user first, asks each alert's user and hands the replies
 * to the model as evidence. The approach changes how the Worker gathers evidence, within what the
 * demo lets it do; it never closes or tags an alert as benign by itself, so an analyst still decides.
 *
 * The approach is matched on its `rule_id` and `first_step` attributes, which Recall returns, so
 * whether a step runs does not depend on a model reading the approach's text. Stands in for a Worker
 * following knowledge from Context Engine's planned procedural dreaming.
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

/** The first recalled approach learned for this rule, as Recall ranked them. */
export const findApproachForRule = (
  results: Array<{
    id: string;
    source: string;
    content: string;
    attributes?: Record<string, unknown>;
  }>,
  ruleId: string
): RecalledApproach | null => {
  const match = results.find(
    ({ attributes }) => attributes?.rule_id === ruleId && typeof attributes?.first_step === 'string'
  );
  if (!match) return null;
  const attributes = match.attributes ?? {};
  return {
    id: match.id,
    ai_index_id: match.source.slice(AI_INDEX_SOURCE_PREFIX.length),
    first_step: String(attributes.first_step),
    content: match.content,
    attributes,
  };
};

export const renderApproach = (approach: RecalledApproach): string => {
  const trust =
    typeof approach.attributes.trust === 'string' ? `, ${approach.attributes.trust}` : '';
  const count =
    typeof approach.attributes.learned_from_count === 'number'
      ? `, learned from ${approach.attributes.learned_from_count} closed investigations`
      : '';
  return `[${approach.id}] Learned investigation approach for this rule (learned knowledge${trust}${count}):\n${approach.content}`;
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
      const nothing = { approach: null, asked: [], asked_alert_ids: [], context_text: '' };

      const { results } = await contextEngine.getRecallClient(request).recall({
        query: `How to investigate alerts of detection rule "${input.rule_name}" (rule id ${input.rule_id}): the learned investigation approach and its first step`,
        include: input.ai_index_ids.map((id) => `${AI_INDEX_SOURCE_PREFIX}${id}` as const),
      });
      const approach = findApproachForRule(results, input.rule_id);
      if (!approach) return { output: nothing };
      if (approach.first_step !== APPROACH_FIRST_STEP_ASK_USER) {
        return { output: { ...nothing, approach, context_text: renderApproach(approach) } };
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
          asked,
          asked_alert_ids: asked.map(({ alert_id: alertId }) => alertId),
          context_text: [renderApproach(approach), ...asked.map(renderAskedUser)].join('\n\n'),
        },
      };
    },
  });
