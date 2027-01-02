/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ConnectorContractUnion } from '@kbn/workflows';
import { getAllConnectors, getStepExposure } from '@kbn/workflows-management-plugin/common/schema';
import {
  prefetchConnectors,
  prefetchStepDefinitions,
  prefetchTriggerDefinitions,
} from './prefetch';

jest.mock('@kbn/workflows-management-plugin/common/schema', () => ({
  getAllConnectors: jest.fn().mockReturnValue([]),
  getStepExposure: jest.fn().mockReturnValue('open'),
  isDeprecatedStepType: jest.requireActual('@kbn/workflows-management-plugin/common/schema')
    .isDeprecatedStepType,
}));

const getAllConnectorsMock = getAllConnectors as jest.MockedFunction<typeof getAllConnectors>;
const getStepExposureMock = jest.mocked(getStepExposure);

const buildApi = (
  overrides: Partial<{
    getAvailableConnectors: jest.Mock;
    getTriggerSchemaOptions: jest.Mock;
    getRegisteredTriggers: jest.Mock;
  }> = {}
) =>
  ({
    getAvailableConnectors:
      overrides.getAvailableConnectors ??
      jest.fn().mockResolvedValue({ connectorTypes: {}, totalConnectors: 0 }),
    getTriggerSchemaOptions:
      overrides.getTriggerSchemaOptions ?? jest.fn().mockReturnValue({ includeFormTrigger: false }),
    getRegisteredTriggers: overrides.getRegisteredTriggers ?? jest.fn().mockResolvedValue([]),
  }) as any;

beforeEach(() => {
  getAllConnectorsMock.mockReset();
  getAllConnectorsMock.mockReturnValue([]);
  getStepExposureMock.mockReset();
  getStepExposureMock.mockReturnValue('open');
});

describe('prefetch helpers', () => {
  describe('prefetchConnectors', () => {
    it('returns compact summaries from a connectorTypes map with sub-actions', async () => {
      const api = buildApi({
        getAvailableConnectors: jest.fn().mockResolvedValue({
          connectorTypes: {
            '.jira': {
              instances: [{ id: 'jira-1', name: 'Eng Jira' }],
              subActions: [],
              enabled: true,
            },
            '.inference': {
              instances: [{ id: 'inf-1', name: 'GPT' }],
              subActions: [{ name: 'completion' }, { name: 'rerank' }],
              enabled: true,
            },
          },
          totalConnectors: 2,
        }),
      });

      const result = await prefetchConnectors({ api, spaceId: 'default', request: {} as any });

      expect(result).toEqual([
        { id: 'jira-1', name: 'Eng Jira', actionTypeId: '.jira', stepTypes: ['jira'] },
        {
          id: 'inf-1',
          name: 'GPT',
          actionTypeId: '.inference',
          stepTypes: ['inference.completion', 'inference.rerank'],
        },
      ]);
    });
  });

  describe('prefetchStepDefinitions', () => {
    it('returns id/label/description/category for built-ins and connector-derived steps', async () => {
      const result = await prefetchStepDefinitions({
        api: buildApi(),
        spaceId: 'default',
        request: {} as any,
      });

      expect(result.length).toBeGreaterThan(0);
      for (const def of result) {
        expect(def).toEqual(
          expect.objectContaining({
            id: expect.any(String),
            label: expect.any(String),
            category: expect.any(String),
          })
        );
      }
    });

    it('excludes deprecated steps', async () => {
      const result = await prefetchStepDefinitions({
        api: buildApi(),
        spaceId: 'default',
        request: {} as any,
      });

      for (const def of result) {
        expect((def as any).deprecated).toBeFalsy();
      }
    });

    it('includes connector contracts returned by getAllConnectors (e.g. elasticsearch.request)', async () => {
      const esRequest = {
        type: 'elasticsearch.request',
        summary: 'Elasticsearch Request',
        description: 'Make a generic request to an Elasticsearch API',
        paramsSchema: {},
        outputSchema: {},
      } as unknown as ConnectorContractUnion;

      const customStep = {
        type: 'agent_builder.run_agent',
        summary: 'Run Agent',
        description: 'Invokes an Agent Builder agent.',
        paramsSchema: {},
        outputSchema: {},
      } as unknown as ConnectorContractUnion;

      getAllConnectorsMock.mockReturnValue([esRequest, customStep]);

      const result = await prefetchStepDefinitions({
        api: buildApi(),
        spaceId: 'default',
        request: {} as any,
      });

      const ids = result.map((d) => d.id);
      expect(ids).toContain('elasticsearch.request');
      expect(ids).toContain('agent_builder.run_agent');

      const entry = result.find((d) => d.id === 'elasticsearch.request');
      expect(entry).toEqual(
        expect.objectContaining({
          id: 'elasticsearch.request',
          label: 'Elasticsearch Request',
          category: 'elasticsearch',
        })
      );
    });

    it('keeps internal steps and excludes managed-only steps', async () => {
      const createStep = (type: string) =>
        ({
          type,
          summary: type,
          description: type,
          paramsSchema: {},
          outputSchema: {},
        }) as unknown as ConnectorContractUnion;

      getAllConnectorsMock.mockReturnValue([
        createStep('custom.internal'),
        createStep('custom.managedOnly'),
      ]);
      getStepExposureMock.mockImplementation((stepType: string) => {
        if (stepType === 'custom.internal') return 'internal';
        if (stepType === 'custom.managedOnly') return 'managed_only';
        return 'open';
      });

      const result = await prefetchStepDefinitions({
        api: buildApi(),
        spaceId: 'default',
        request: {} as any,
      });

      const ids = result.map((d) => d.id);
      expect(ids).toContain('custom.internal');
      expect(ids).not.toContain('custom.managedOnly');
    });

    it('does not let a dynamic connector of the same type bring back a managed-only step', async () => {
      getStepExposureMock.mockImplementation((stepType: string) =>
        stepType === 'custom.managedOnly' ? 'managed_only' : 'open'
      );

      const result = await prefetchStepDefinitions({
        api: buildApi({
          getAvailableConnectors: jest.fn().mockResolvedValue({
            connectorTypes: {
              '.custom': {
                instances: [],
                subActions: [{ name: 'managedOnly' }, { name: 'open' }],
                enabled: true,
              },
            },
            totalConnectors: 1,
          }),
        }),
        spaceId: 'default',
        request: {} as any,
      });

      const ids = result.map((d) => d.id);
      expect(ids).toContain('custom.open');
      expect(ids).not.toContain('custom.managedOnly');
    });
  });

  it('leaves out the legacy connectors and their steps', async () => {
    const deps = {
      api: buildApi({
        getAvailableConnectors: jest.fn().mockResolvedValue({
          connectorTypes: Object.fromEntries(
            [
              'slack',
              'slack_api',
              'slack2',
              'teams',
              'pagerduty',
              'servicenow',
              'servicenow_search',
            ].map((type) => [
              `.${type}`,
              {
                instances: [{ id: `${type}-1`, name: type }],
                subActions: ['slack', 'teams', 'pagerduty', 'servicenow'].includes(type)
                  ? []
                  : [{ name: 'post' }],
                enabled: true,
              },
            ])
          ),
          totalConnectors: 7,
        }),
      }),
      spaceId: 'default',
      request: {} as any,
    };

    const connectors = await prefetchConnectors(deps);
    const steps = await prefetchStepDefinitions(deps);

    expect(connectors.map(({ id }) => id)).toEqual(['slack2-1', 'servicenow_search-1']);
    expect(
      steps.map(({ id }) => id).filter((id) => /^(slack|teams|pagerduty|servicenow)/.test(id))
    ).toEqual(['slack2.post', 'servicenow_search.post']);
  });

  it('leaves out the legacy Slack steps when the connector cache has them', async () => {
    getAllConnectorsMock.mockReturnValue(
      ['slack', 'slack_api.postMessage', 'slack2.sendMessage'].map(
        (type) =>
          ({
            type,
            summary: type,
            description: type,
            paramsSchema: {},
            outputSchema: {},
          }) as unknown as ConnectorContractUnion
      )
    );

    const steps = await prefetchStepDefinitions({
      api: buildApi(),
      spaceId: 'default',
      request: {} as any,
    });

    expect(steps.map(({ id }) => id).filter((id) => id.startsWith('slack'))).toEqual([
      'slack2.sendMessage',
    ]);
  });

  describe('prefetchTriggerDefinitions', () => {
    it('returns id/label/description for the built-in triggers', async () => {
      const result = await prefetchTriggerDefinitions({ api: buildApi() });
      const ids = result.map((t) => t.id);
      expect(ids).toEqual(expect.arrayContaining(['manual', 'scheduled', 'alert']));
      for (const def of result) {
        expect(def).toEqual(
          expect.objectContaining({ id: expect.any(String), label: expect.any(String) })
        );
      }
    });

    it('includes the form trigger only with workflowsManagement.forms.enabled', async () => {
      const ids = async (includeFormTrigger: boolean) =>
        (
          await prefetchTriggerDefinitions({
            api: buildApi({
              getTriggerSchemaOptions: jest.fn().mockReturnValue({ includeFormTrigger }),
            }),
          })
        ).map((t) => t.id);

      expect(await ids(false)).not.toContain('form');
      expect(await ids(true)).toContain('form');
    });

    it('should list registered triggers after the built-ins', async () => {
      const api = buildApi({
        getRegisteredTriggers: jest.fn().mockResolvedValue([
          {
            id: 'inboundWebhook.received',
            title: 'Inbound Webhook - Received',
            description: 'A webhook request arrived',
          },
        ]),
      });
      const result = await prefetchTriggerDefinitions({ api });
      expect(result.at(-1)).toEqual({
        id: 'inboundWebhook.received',
        label: 'Inbound Webhook - Received',
        description: 'A webhook request arrived',
      });
    });
  });
});
