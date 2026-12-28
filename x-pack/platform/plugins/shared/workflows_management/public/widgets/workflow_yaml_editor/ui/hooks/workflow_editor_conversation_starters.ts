/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ConversationStarter } from '@kbn/agent-builder-common';
import { i18n } from '@kbn/i18n';
import type { YamlValidationResult } from '@kbn/workflows-yaml';

const MAX_STARTERS = 3;

const explainStarter: ConversationStarter = {
  label: i18n.translate('workflows.agentBuilder.conversationStarters.explain.label', {
    defaultMessage: 'Explain this workflow',
  }),
  prompt: i18n.translate('workflows.agentBuilder.conversationStarters.explain.prompt', {
    defaultMessage:
      'Explain what this workflow does: its trigger, each step in order, and its output. Point out anything that looks risky or unclear.',
  }),
};

const fixErrorsStarter: ConversationStarter = {
  label: i18n.translate('workflows.agentBuilder.conversationStarters.fixErrors.label', {
    defaultMessage: 'Fix validation errors',
  }),
  prompt: i18n.translate('workflows.agentBuilder.conversationStarters.fixErrors.prompt', {
    defaultMessage: 'Fix the validation errors in this workflow. Explain each fix briefly.',
  }),
};

const setUpConnectorsStarter: ConversationStarter = {
  label: i18n.translate('workflows.agentBuilder.conversationStarters.setUpConnectors.label', {
    defaultMessage: 'Set up missing connectors',
  }),
  prompt: i18n.translate('workflows.agentBuilder.conversationStarters.setUpConnectors.prompt', {
    defaultMessage:
      'This workflow uses connectors that do not exist yet. Help me create them, then update the workflow to use them.',
  }),
};

const testStarter: ConversationStarter = {
  label: i18n.translate('workflows.agentBuilder.conversationStarters.test.label', {
    defaultMessage: 'Test with sample inputs',
  }),
  prompt: i18n.translate('workflows.agentBuilder.conversationStarters.test.prompt', {
    defaultMessage:
      'Run a test of this workflow with realistic sample inputs. Show me the inputs before you run it, then summarize the result.',
  }),
};

const isError = (result: YamlValidationResult) => result.severity === 'error';
const isConnectorError = (result: YamlValidationResult) =>
  isError(result) && result.owner === 'connector-id-validation';

/** Splits editor validation errors into missing-connector errors and all other errors. */
export const getValidationErrorFlags = (
  validationErrors?: YamlValidationResult[] | null
): { hasConnectorErrors: boolean; hasOtherErrors: boolean } => {
  const results = validationErrors ?? [];
  return {
    hasConnectorErrors: results.some(isConnectorError),
    hasOtherErrors: results.some((r) => isError(r) && !isConnectorError(r)),
  };
};

/**
 * Picks up to 3 starters for the workflow editor chat. "Explain" is always first so the
 * position in click telemetry stays stable. Returns undefined for a new workflow, which keeps
 * the Agent Builder defaults.
 */
export const getWorkflowEditorConversationStarters = ({
  isSavedWorkflow,
  isReadOnly,
  hasConnectorErrors,
  hasOtherErrors,
}: {
  isSavedWorkflow: boolean;
  isReadOnly: boolean;
  hasConnectorErrors: boolean;
  hasOtherErrors: boolean;
}): ConversationStarter[] | undefined => {
  if (!isSavedWorkflow) return undefined;
  if (isReadOnly) return [explainStarter];

  const starters = [explainStarter];
  if (hasOtherErrors) starters.push(fixErrorsStarter);
  if (hasConnectorErrors) starters.push(setUpConnectorsStarter);
  if (!hasOtherErrors && !hasConnectorErrors) starters.push(testStarter);
  return starters.slice(0, MAX_STARTERS);
};
