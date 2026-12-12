/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { of } from 'rxjs';
import type { FeatureFlagsStart } from '@kbn/core/server';
import { NIGHTSHIFT_ENABLED_FLAG } from '@kbn/nightshift-shared';
import { createElasticAppsProvider } from './slack_app_provider';

const createProvider = ({ flag = true, assistant = false } = {}) => {
  const getBooleanValue$ = jest.fn().mockReturnValue(of(flag));
  const provider = createElasticAppsProvider({
    getFeatureFlags: async () => ({ getBooleanValue$ }) as unknown as FeatureFlagsStart,
    isAssistantEnabled: () => assistant,
  });
  return { provider, getBooleanValue$ };
};

describe('createElasticAppsProvider', () => {
  it.each([true, false])('isEnabled follows the Nightshift flag (%p)', async (flag) => {
    const { provider, getBooleanValue$ } = createProvider({ flag });
    await expect(provider.isEnabled?.()).resolves.toBe(flag);
    expect(getBooleanValue$).toHaveBeenCalledWith(NIGHTSHIFT_ENABLED_FLAG, false);
  });

  it.each([
    [true, ['nightshift.assistant', 'nightshift.investigation']],
    [false, ['nightshift.investigation']],
  ])('with the assistant enabled %p, lists %p', (assistant, expected) => {
    expect(createProvider({ assistant }).provider.getAgentIds()).toEqual(expected);
  });

  it('scopes the managed API key to the Nightshift agent role', () => {
    const { apiKey } = createProvider().provider;

    expect(apiKey.metadata).toEqual(
      expect.objectContaining({ managed: true, managed_by: 'nightshift-relay' })
    );
    expect(apiKey.kibana_role_descriptors.nightshift_relay_agent_builder).toEqual({
      elasticsearch: {
        cluster: ['monitor_inference'],
        indices: [
          {
            names: ['traces-*', 'logs-*', 'metrics-*', 'apm-*'],
            privileges: ['read', 'view_index_metadata'],
          },
          {
            names: [
              'ai-index-idx-nightshift-wiki',
              'ai-index-idx-nightshift-semantic-memory',
              'ai-index-idx-nightshift-decision-trees',
            ],
            privileges: ['read', 'view_index_metadata', 'write', 'auto_configure'],
          },
        ],
        run_as: [],
      },
      kibana: [
        {
          spaces: ['*'],
          feature: {
            nightshift: ['minimal_all'],
            agentBuilder: ['minimal_all', 'invoke_bound_agents'],
            actions: ['read'],
            workflowsManagement: ['read'],
          },
        },
      ],
    });
  });
});
