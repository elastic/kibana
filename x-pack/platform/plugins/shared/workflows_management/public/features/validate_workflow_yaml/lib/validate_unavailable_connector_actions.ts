/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { LineCounter } from 'yaml';
import { i18n } from '@kbn/i18n';
import type { ConnectorTypeInfo } from '@kbn/workflows';
import type { YamlValidationResult } from '@kbn/workflows-yaml';
import {
  getValueFromValueNode,
  type StepInfo,
  type WorkflowLookup,
} from '../../../entities/workflows/store/workflow_detail/utils/build_workflow_lookup';
import {
  getSlackChannelRequirement,
  getUnavailableConnectorAction,
} from '../../../shared/lib/action_type_utils';

const validateStep = (
  step: StepInfo,
  connectorTypes: Record<string, ConnectorTypeInfo>,
  lineCounter: LineCounter
): YamlValidationResult | undefined => {
  const connectorId = getValueFromValueNode(step.propInfos['connector-id']?.valueNode);
  if (typeof connectorId !== 'string') {
    return undefined;
  }

  const typeRange = step.propInfos.type?.valueNode.range;
  if (!typeRange) {
    return undefined;
  }

  const [startOffset, endOffset] = typeRange;
  const startPos = lineCounter.linePos(startOffset);
  const endPos = lineCounter.linePos(endOffset);
  const location = {
    hoverMessage: null,
    startLineNumber: startPos.line,
    startColumn: startPos.col,
    endLineNumber: endPos.line,
    endColumn: endPos.col,
  };

  const unavailable = getUnavailableConnectorAction(connectorTypes, connectorId, step.stepType);
  if (unavailable) {
    return {
      id: `unsupported-connector-action-${step.stepId}-${startPos.line}-${startPos.col}`,
      owner: 'connector-capability-validation',
      ruleId: 'unsupportedConnectorAction',
      severity: 'warning',
      message: i18n.translate(
        'workflows.validateUnavailableConnectorActions.unsupportedActionMessage',
        {
          defaultMessage:
            'Action "{action}" is not available for connector "{connectorName}" because of its authentication method.',
          values: { action: unavailable.subAction, connectorName: unavailable.connectorName },
        }
      ),
      ...location,
    };
  }

  const slackChannel = getSlackChannelRequirement(connectorTypes, connectorId, step.stepType);
  const hasChannel = Boolean(step.propInfos['with.channel']);
  if (slackChannel?.needsChannel && !hasChannel) {
    return {
      id: `missing-slack-channel-${step.stepId}-${startPos.line}-${startPos.col}`,
      owner: 'connector-capability-validation',
      ruleId: 'missingSlackChannel',
      severity: 'warning',
      message: i18n.translate(
        'workflows.validateUnavailableConnectorActions.missingSlackChannelMessage',
        {
          defaultMessage: 'Connector "{connectorName}" needs a "channel" to send a message.',
          values: { connectorName: slackChannel.connectorName },
        }
      ),
      ...location,
    };
  }

  if (slackChannel && !slackChannel.needsChannel && hasChannel) {
    return {
      id: `unsupported-slack-channel-${step.stepId}-${startPos.line}-${startPos.col}`,
      owner: 'connector-capability-validation',
      ruleId: 'unsupportedSlackChannel',
      severity: 'warning',
      message: i18n.translate(
        'workflows.validateUnavailableConnectorActions.unsupportedSlackChannelMessage',
        {
          defaultMessage:
            'Connector "{connectorName}" uses an incoming webhook, which has a fixed channel. Remove "channel", or the step fails.',
          values: { connectorName: slackChannel.connectorName },
        }
      ),
      ...location,
    };
  }

  return undefined;
};

export function validateUnavailableConnectorActions(
  workflowLookup: WorkflowLookup,
  connectorTypes: Record<string, ConnectorTypeInfo>,
  lineCounter: LineCounter
): YamlValidationResult[] {
  return Object.values(workflowLookup.steps).flatMap((step) => {
    const result = validateStep(step, connectorTypes, lineCounter);
    return result ? [result] : [];
  });
}
