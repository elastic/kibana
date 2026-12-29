/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { type LineCounter, Scalar } from 'yaml';
import type { ConnectorTypeInfo } from '@kbn/workflows';
import { validateUnavailableConnectorActions } from './validate_unavailable_connector_actions';
import type { StepPropInfo } from '../../../entities/workflows/store/workflow_detail/utils/build_workflow_lookup';
import { createStepInfo, createWorkflowLookup } from '../../../shared/test_utils';

const mockLineCounter: LineCounter = {
  linePos: (offset: number) => ({ line: offset + 1, col: 1 }),
  lineStarts: [],
  addNewLine: (offset: number) => offset + 1,
};

const createPropInfo = (path: string[], value: unknown, start: number): StepPropInfo => {
  const keyNode = new Scalar(path[path.length - 1]);
  keyNode.range = [0, 4, 4];
  const valueNode = new Scalar(value);
  valueNode.range = [start, start + 10, start + 10];
  return { path, keyNode, valueNode };
};

const connectorTypes: Record<string, ConnectorTypeInfo> = {
  '.slack2': {
    actionTypeId: '.slack2',
    displayName: 'Slack',
    enabled: true,
    enabledInConfig: true,
    enabledInLicense: true,
    minimumLicenseRequired: 'enterprise',
    subActions: [
      { name: 'searchMessages', displayName: 'Search messages' },
      { name: 'sendMessage', displayName: 'Send message' },
    ],
    instances: [
      {
        id: 'slack-webhook',
        name: 'Slack webhook',
        isPreconfigured: false,
        isDeprecated: false,
        supportedSubActions: ['sendMessage'],
      },
      {
        id: 'slack-bot-token',
        name: 'Slack bot token',
        isPreconfigured: false,
        isDeprecated: false,
        supportedSubActions: ['listChannels', 'sendMessage'],
      },
    ],
  },
};

describe('validateUnavailableConnectorActions', () => {
  it('warns when the selected connector auth does not support the action', () => {
    const step = createStepInfo({
      stepId: 'search_slack',
      stepType: 'slack2.searchMessages',
      propInfos: {
        type: createPropInfo(['type'], 'slack2.searchMessages', 10),
        'connector-id': createPropInfo(['connector-id'], 'slack-webhook', 30),
      },
    });

    const results = validateUnavailableConnectorActions(
      createWorkflowLookup([step]),
      connectorTypes,
      mockLineCounter
    );

    expect(results).toEqual([
      expect.objectContaining({
        owner: 'connector-capability-validation',
        ruleId: 'unsupportedConnectorAction',
        severity: 'warning',
        message: expect.stringContaining(
          'Action "searchMessages" is not available for connector "Slack webhook"'
        ),
      }),
    ]);
  });

  it('does not warn for a supported action', () => {
    const step = createStepInfo({
      stepId: 'send_slack',
      stepType: 'slack2.sendMessage',
      propInfos: {
        type: createPropInfo(['type'], 'slack2.sendMessage', 10),
        'connector-id': createPropInfo(['connector-id'], 'slack-webhook', 30),
      },
    });

    expect(
      validateUnavailableConnectorActions(
        createWorkflowLookup([step]),
        connectorTypes,
        mockLineCounter
      )
    ).toEqual([]);
  });

  it.each([
    { connectorId: 'slack-bot-token', channel: undefined, ruleIds: ['missingSlackChannel'] },
    { connectorId: 'slack-bot-token', channel: '{{ inputs.channel }}', ruleIds: [] },
    { connectorId: 'slack-webhook', channel: undefined, ruleIds: [] },
    { connectorId: 'slack-webhook', channel: 'C123', ruleIds: ['unsupportedSlackChannel'] },
  ])(
    'reports $ruleIds for $connectorId with channel $channel',
    ({ connectorId, channel, ruleIds }) => {
      const step = createStepInfo({
        stepId: 'send_slack',
        stepType: 'slack2.sendMessage',
        propInfos: {
          type: createPropInfo(['type'], 'slack2.sendMessage', 10),
          'connector-id': createPropInfo(['connector-id'], connectorId, 30),
          ...(channel ? { 'with.channel': createPropInfo(['with', 'channel'], channel, 50) } : {}),
        },
      });

      expect(
        validateUnavailableConnectorActions(
          createWorkflowLookup([step]),
          connectorTypes,
          mockLineCounter
        ).map(({ ruleId }) => ruleId)
      ).toEqual(ruleIds);
    }
  );

  it('does not report unknown actions as authentication failures', () => {
    const step = createStepInfo({
      stepId: 'unknown_slack',
      stepType: 'slack2.unknownAction',
      propInfos: {
        type: createPropInfo(['type'], 'slack2.unknownAction', 10),
        'connector-id': createPropInfo(['connector-id'], 'slack-webhook', 30),
      },
    });

    expect(
      validateUnavailableConnectorActions(
        createWorkflowLookup([step]),
        connectorTypes,
        mockLineCounter
      )
    ).toEqual([]);
  });
});
