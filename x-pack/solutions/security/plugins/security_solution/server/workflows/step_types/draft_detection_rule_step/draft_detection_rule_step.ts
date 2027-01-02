/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, Logger } from '@kbn/core/server';
import type { ChatCompletionTokenCount } from '@kbn/inference-common';
import { ENABLE_ESQL } from '@kbn/esql-utils';
import { RULES_UI_EDIT } from '@kbn/security-solution-features/constants';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import type { ExperimentalFeatures } from '../../../../common';
import { RULES_FEATURE_ID } from '../../../../common/constants';
import type { EsqlRuleCreateProps } from '../../../../common/api/detection_engine/model/rule_schema';
import {
  draftDetectionRuleStepCommonDefinition,
  type DraftedRule,
} from '../../../../common/workflows/step_types/draft_detection_rule_step/draft_detection_rule_step_common';
import { getBuildAgent } from '../../../lib/detection_engine/ai_rule_creation/agent';
import type {
  SecuritySolutionPluginStart,
  SecuritySolutionPluginStartDependencies,
} from '../../../plugin_contract';

interface Usage {
  connectorId?: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  cacheWriteTokens: number;
  llmCalls: number;
}

const emptyRule: DraftedRule = {
  name: '',
  description: '',
  query: '',
  language: 'esql',
  type: 'esql',
  interval: '',
  from: '',
  to: '',
  severity: 'low',
  risk_score: 0,
  threat: [],
  tags: [],
};

// Fixed text: the graph's own messages repeat the request, which holds Hunt's evidence.
const rejectionReasons: Record<string, string> = {
  NO_DATA: 'No index holds the data this rule needs.',
  INVALID_OUTPUT: 'The drafted rule failed validation.',
  INCOHERENT: 'The request did not describe a behavior to detect.',
  NOT_SECURITY_RELEVANT: 'The request is not a security detection.',
};

/** The fields the rule creation workflow reads. */
export const toDraftedRule = (rule: Partial<EsqlRuleCreateProps>): DraftedRule => ({
  name: rule.name ?? '',
  description: rule.description ?? '',
  query: rule.query ?? '',
  language: 'esql',
  type: 'esql',
  interval: rule.interval ?? '',
  from: rule.from ?? '',
  to: rule.to ?? '',
  severity: rule.severity ?? 'low',
  risk_score: rule.risk_score ?? 0,
  threat: (rule.threat ?? []) as DraftedRule['threat'],
  tags: rule.tags ?? [],
});

/** Counts one model call, the way Agent Builder sums a round: thinking is output. */
export const addCall = (usage: Usage, { tokens }: { tokens?: ChatCompletionTokenCount }): void => {
  usage.llmCalls += 1;
  usage.inputTokens += tokens?.prompt ?? 0;
  usage.outputTokens += (tokens?.completion ?? 0) + (tokens?.thinking ?? 0);
  usage.cachedTokens += tokens?.cached ?? 0;
  usage.cacheWriteTokens += tokens?.cacheWrite ?? 0;
};

export const getDraftDetectionRuleStepDefinition = ({
  core,
  logger,
  experimentalFeatures,
}: {
  core: CoreSetup<SecuritySolutionPluginStartDependencies, SecuritySolutionPluginStart>;
  logger: Logger;
  experimentalFeatures: ExperimentalFeatures;
}) =>
  createServerStepDefinition({
    ...draftDetectionRuleStepCommonDefinition,
    handler: async ({ input, contextManager, abortSignal }) => {
      const usage: Usage = {
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        cacheWriteTokens: 0,
        llmCalls: 0,
      };
      const noRule = (reason: string, code = '') => ({
        output: { rule: emptyRule, rejection_code: code, reason, metadata: { usage } },
      });

      if (!experimentalFeatures.aiRuleCreationEnabled) {
        return noRule('AI rule creation is not enabled.');
      }
      if (experimentalFeatures.esqlRulesDisabled) {
        return noRule('ES|QL detection rules are disabled.');
      }

      const request = contextManager.getFakeRequest();
      const [coreStart, plugins] = await core.getStartServices();
      const savedObjectsClient = coreStart.savedObjects.getScopedClient(request);

      if (!(await coreStart.uiSettings.asScopedToClient(savedObjectsClient).get(ENABLE_ESQL))) {
        return noRule('ES|QL is disabled in this space.');
      }

      // The same gate as the rule creation tool, which mirrors the rule edit UI.
      const { hasAllRequested } =
        await plugins.security.authz.checkPrivilegesDynamicallyWithRequest(request)({
          kibana: [plugins.security.authz.actions.ui.get(RULES_FEATURE_ID, RULES_UI_EDIT)],
        });
      if (!hasAllRequested) {
        return noRule('The workflow user does not have the privilege to create detection rules.');
      }

      const model = await plugins.inference.getChatModel({
        request,
        featureId: input.feature_id,
        callbacks: { complete: [(event) => addCall(usage, event)] },
        chatModelOptions: {
          telemetryMetadata: { pluginId: input.plugin_id, aggregateBy: input.aggregate_by },
        },
      });
      const { connectorId } = model.getConnector();
      usage.connectorId = connectorId;

      const graph = await getBuildAgent({
        model,
        logger,
        inference: plugins.inference,
        connectorId,
        request,
        esClient: contextManager.getScopedEsClient(),
        savedObjectsClient,
        rulesClient: await plugins.alerting.getRulesClientWithRequest(request),
        mitreDataClient: plugins.mitreAttack?.getMitreDataClient?.(),
        combineMetadata: input.combine_metadata,
      });
      const result = await graph.invoke(
        { userQuery: input.user_query, context: input.context },
        { signal: abortSignal }
      );

      if (result.rejectionReason) {
        const { code } = result.rejectionReason;
        return noRule(rejectionReasons[code] ?? 'No rule could be drafted.', code);
      }
      if (result.errors.length > 0) {
        return noRule(result.errors.join('; '));
      }
      return {
        output: {
          rule: toDraftedRule(result.rule),
          rejection_code: '',
          reason: '',
          metadata: { usage },
        },
      };
    },
  });
