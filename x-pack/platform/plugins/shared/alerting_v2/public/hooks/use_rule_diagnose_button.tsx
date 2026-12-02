/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useState } from 'react';
import { EuiButtonEmpty } from '@elastic/eui';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-plugin/public';
import type { RuleExecutionView, RuleResponse } from '@kbn/alerting-v2-schemas';
import { PluginStart } from '@kbn/core-di';
import { CoreStart, useService } from '@kbn/core-di-browser';
import { i18n } from '@kbn/i18n';
import { useAlertingV2ExperimentalFeatures } from './use_alerting_v2_experimental_features';
import { useAreAgentBuilderSkillsAvailable } from './use_are_agent_builder_skills_available';
import { RulesApi } from '../services/rules_api';
import { buildRuleDiagnosisHandoff } from '../pages/execution_history_page/diagnose/build_rule_diagnosis_handoff';

const DIAGNOSE_LABEL = i18n.translate('xpack.alertingV2.executionHistory.rulesTab.diagnose.label', {
  defaultMessage: 'Diagnose',
});

const HANDOFF_ERROR_TITLE = i18n.translate(
  'xpack.alertingV2.executionHistory.rulesTab.diagnose.handoffErrorTitle',
  { defaultMessage: 'Unable to start AI diagnosis' }
);

interface UseRuleDiagnoseButtonParams {
  /** Resolves a rule name for the prompt and conversation title; falls back to the rule id. */
  getRuleName: (ruleId: string) => string | undefined;
}

/**
 * Returns a renderer for the failed-rule "Diagnose" action, or `null` when the user lacks the
 * Agent Builder capability or Agent Builder is not available, so callers do not mount the button.
 * Licensing and LLM connector checks are left to Agent Builder.
 */
export const useRuleDiagnoseButton = ({
  getRuleName,
}: UseRuleDiagnoseButtonParams): ((execution: RuleExecutionView) => React.ReactNode) | null => {
  const rulesApi = useService(RulesApi);
  const agentBuilder = useService(PluginStart<AgentBuilderPluginStart>('agentBuilder'), {
    optional: true,
  });
  const { toasts } = useService(CoreStart('notifications'));
  const areSkillsAvailable = useAreAgentBuilderSkillsAvailable();
  const experimentalFeaturesEnabled = useAlertingV2ExperimentalFeatures();
  // The diagnosis skill is only registered for spaces with experimental features enabled.
  const isAvailable = areSkillsAvailable && experimentalFeaturesEnabled && agentBuilder != null;
  const [loadingExecutionId, setLoadingExecutionId] = useState<string | null>(null);

  const onDiagnose = useCallback(
    async (execution: RuleExecutionView) => {
      if (!agentBuilder) {
        return;
      }
      setLoadingExecutionId(execution.id);

      let rule: RuleResponse | null = null;
      try {
        rule = await rulesApi.getRule(execution.rule.id);
      } catch {
        // The rule may have been deleted or be unreadable; diagnose from the execution alone.
      }

      try {
        const { initialMessage, sessionTag, attachments } = buildRuleDiagnosisHandoff({
          execution,
          ruleName: rule?.metadata.name ?? getRuleName(execution.rule.id) ?? execution.rule.id,
          rule,
        });
        agentBuilder.openChat({
          newConversation: true,
          sessionTag,
          attachments,
          initialMessage,
          autoSendInitialMessage: true,
        });
      } catch (error) {
        toasts.addError(error instanceof Error ? error : new Error(String(error)), {
          title: HANDOFF_ERROR_TITLE,
        });
      } finally {
        setLoadingExecutionId(null);
      }
    },
    [agentBuilder, rulesApi, toasts, getRuleName]
  );

  const renderDiagnoseButton = useCallback(
    (execution: RuleExecutionView): React.ReactNode => {
      const isLoading = loadingExecutionId === execution.id;
      return (
        <EuiButtonEmpty
          size="xs"
          iconType="sparkles"
          onClick={() => {
            void onDiagnose(execution);
          }}
          isLoading={isLoading}
          isDisabled={isLoading}
          data-test-subj="ruleExecutionDiagnoseButton"
        >
          {DIAGNOSE_LABEL}
        </EuiButtonEmpty>
      );
    },
    [loadingExecutionId, onDiagnose]
  );

  return isAvailable ? renderDiagnoseButton : null;
};
