/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  SYSTEM_SECURITY_WORKER_DETECTION_RULE_COVERAGE_ID,
  SYSTEM_SECURITY_WORKER_DETECTION_RULE_TUNING_ID,
  SYSTEM_SECURITY_WORKER_FLOOR_ALERT_TRIAGE_ID,
  SYSTEM_SECURITY_WORKER_FLOOR_ATTACK_DISCOVERY_ID,
  SYSTEM_SECURITY_WORKER_FORENSICS_ENDPOINT_ANALYSIS_ID,
} from '@kbn/alertzero-common';
import { ToolingLog } from '@kbn/tooling-log';
import type { KibanaRequester } from './auth';
import {
  PERF_WORKER_SCHEDULE_INTERVALS,
  createMockLlmInferenceEndpoint,
  enableAlertZeroSettings,
  enableWorkers,
  pinModelTiers,
  unpinMockModelTiers,
} from './kibana_setup';

const createRequester = (settings: Record<string, object>) => {
  const request = jest.fn().mockImplementation(async ({ method }: { method: string }) => ({
    data: method === 'GET' ? { settings } : {},
  }));
  const kbn: KibanaRequester = { request: request as KibanaRequester['request'] };
  return { kbn, request };
};

describe('enableAlertZeroSettings', () => {
  it('skips settings the config overrides, which Kibana refuses to write', async () => {
    const { kbn, request } = createRequester({
      'securitySolution:enableAlertZero': { isOverridden: true, userValue: true },
    });

    await enableAlertZeroSettings(kbn, new ToolingLog());

    expect(request).toHaveBeenLastCalledWith(
      expect.objectContaining({
        method: 'POST',
        body: {
          changes: {
            'securitySolution:alertAnalysisWorkflowEnabled': true,
            'securitySolution:enableAttackDiscoveryWorkflows': true,
            'contextEngine:enabled': true,
            'genAiSettings:tokenUsageTracking': true,
          },
        },
      })
    );
  });

  it('writes nothing when every setting is overridden', async () => {
    const { kbn, request } = createRequester({
      'securitySolution:enableAlertZero': { isOverridden: true, userValue: true },
      'securitySolution:alertAnalysisWorkflowEnabled': { isOverridden: true, userValue: true },
      'securitySolution:enableAttackDiscoveryWorkflows': { isOverridden: true, userValue: true },
      'contextEngine:enabled': { isOverridden: true, userValue: true },
      'genAiSettings:tokenUsageTracking': { isOverridden: true, userValue: true },
    });

    await enableAlertZeroSettings(kbn, new ToolingLog());

    expect(request).toHaveBeenCalledTimes(1);
  });
});

describe('pinModelTiers', () => {
  it("pins the AlertZero tiers and Agent Builder's Fast models, keeping other features", async () => {
    const request = jest
      .fn()
      .mockImplementation(async ({ method, path }: { method: string; path: string }) => {
        if (method !== 'GET') return { data: {} };
        if (path.includes('search_inference_endpoints')) {
          return {
            data: {
              data: {
                features: [
                  { feature_id: 'agent_builder_fast', endpoints: [{ id: 'eis-flash-lite' }] },
                  { feature_id: 'observability_ai', endpoints: [{ id: 'eis-sonnet' }] },
                ],
              },
            },
          };
        }
        return { data: { settings: {} } };
      });
    const kbn: KibanaRequester = { request: request as KibanaRequester['request'] };

    await pinModelTiers({ kbn, log: new ToolingLog(), modelId: 'mock' });

    const put = request.mock.calls.find(([{ method }]) => method === 'PUT')?.[0];
    expect(put.body.features).toEqual([
      { feature_id: 'observability_ai', endpoints: [{ id: 'eis-sonnet' }] },
      { feature_id: 'alertzero_efficient', endpoints: [{ id: 'mock' }] },
      { feature_id: 'alertzero_balanced', endpoints: [{ id: 'mock' }] },
      { feature_id: 'alertzero_frontier', endpoints: [{ id: 'mock' }] },
      { feature_id: 'alertzero_template_models', endpoints: [{ id: 'mock' }] },
      { feature_id: 'agent_builder_fast', endpoints: [{ id: 'mock' }] },
    ]);
  });
});

describe('unpinMockModelTiers', () => {
  const createStack = (defaultConnector: string) => {
    const request = jest
      .fn()
      .mockImplementation(async ({ method, path }: { method: string; path: string }) => {
        if (method !== 'GET') return { data: {} };
        if (path === '/api/actions/connectors') {
          return {
            data: [
              {
                id: 'mock-connector',
                name: 'AlertZero perf mock LLM',
                connector_type_id: '.gen-ai',
              },
              { id: 'team-connector', name: 'Team', connector_type_id: '.gen-ai' },
            ],
          };
        }
        if (path.includes('search_inference_endpoints')) {
          return {
            data: {
              data: {
                features: [
                  {
                    feature_id: 'alertzero_efficient',
                    endpoints: [{ id: 'alertzero-perf-mock-llm' }],
                  },
                  { feature_id: 'alertzero_frontier', endpoints: [{ id: 'mock-connector' }] },
                  {
                    feature_id: 'alertzero_balanced',
                    endpoints: [{ id: 'team-connector' }, { id: 'alertzero-perf-mock-llm' }],
                  },
                  { feature_id: 'observability_ai', endpoints: [{ id: 'team-connector' }] },
                ],
              },
            },
          };
        }
        return {
          data: {
            settings: { 'genAiSettings:defaultAIConnector': { userValue: defaultConnector } },
          },
        };
      });
    return { kbn: { request: request as KibanaRequester['request'] }, request };
  };

  it("removes the mock's pins and default connector, keeping other assignments", async () => {
    const { kbn, request } = createStack('alertzero-perf-mock-llm');

    await unpinMockModelTiers({ kbn, log: new ToolingLog() });

    const writes = request.mock.calls.map(([options]) => options).filter((o) => o.method !== 'GET');
    expect(writes.map(({ method, body }) => ({ method, body }))).toEqual([
      {
        method: 'PUT',
        body: {
          features: [
            { feature_id: 'alertzero_balanced', endpoints: [{ id: 'team-connector' }] },
            { feature_id: 'observability_ai', endpoints: [{ id: 'team-connector' }] },
          ],
        },
      },
      { method: 'POST', body: { changes: { 'genAiSettings:defaultAIConnector': null } } },
    ]);
  });

  it('keeps a default connector that is not the mock', async () => {
    const { kbn, request } = createStack('team-connector');

    await unpinMockModelTiers({ kbn, log: new ToolingLog() });

    expect(request.mock.calls.filter(([{ method }]) => method === 'POST')).toEqual([]);
  });
});

describe('createMockLlmInferenceEndpoint', () => {
  const originalFetch = global.fetch;
  const endpointUrl = 'https://es.example/_inference/chat_completion/alertzero-perf-mock-llm';
  const options = {
    esUrl: 'https://es.example/',
    auth: { Authorization: 'ApiKey es-key' },
    log: new ToolingLog(),
    url: 'https://mock.example/v1/chat/completions',
    apiKey: 'mock-key',
  };

  afterEach(() => {
    global.fetch = originalFetch;
  });

  const mockFetch = (...statuses: number[]) => {
    const fetchMock = jest.fn();
    for (const status of statuses) {
      fetchMock.mockResolvedValueOnce(new Response('{}', { status }));
    }
    global.fetch = fetchMock;
    return fetchMock;
  };

  it('creates an openai chat_completion endpoint pointing at the mock', async () => {
    const fetchMock = mockFetch(404, 200);

    await expect(createMockLlmInferenceEndpoint(options)).resolves.toBe('alertzero-perf-mock-llm');

    expect(fetchMock.mock.calls.map(([url, { method }]) => [url, method])).toEqual([
      [endpointUrl, 'GET'],
      [endpointUrl, 'PUT'],
    ]);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({
      service: 'openai',
      service_settings: {
        url: 'https://mock.example/v1/chat/completions',
        api_key: 'mock-key',
        model_id: 'mock-llm',
      },
    });
    expect(fetchMock.mock.calls[1][1].headers).toMatchObject({ Authorization: 'ApiKey es-key' });
  });

  it('recreates an existing endpoint so it gets the current URL and key', async () => {
    const fetchMock = mockFetch(200, 200, 200);

    await createMockLlmInferenceEndpoint(options);

    expect(fetchMock.mock.calls.map(([, { method }]) => method)).toEqual(['GET', 'DELETE', 'PUT']);
  });

  it('fails when Elasticsearch refuses the endpoint', async () => {
    mockFetch(404, 403);

    await expect(createMockLlmInferenceEndpoint(options)).rejects.toThrow(
      'Creating inference endpoint alertzero-perf-mock-llm failed with 403'
    );
  });
});

describe('PERF_WORKER_SCHEDULE_INTERVALS', () => {
  it('shortens triage, Attack Discovery, coverage and tuning for short cost runs', () => {
    expect(PERF_WORKER_SCHEDULE_INTERVALS).toEqual({
      [SYSTEM_SECURITY_WORKER_FLOOR_ALERT_TRIAGE_ID]: '1m',
      [SYSTEM_SECURITY_WORKER_FLOOR_ATTACK_DISCOVERY_ID]: '15m',
      [SYSTEM_SECURITY_WORKER_DETECTION_RULE_COVERAGE_ID]: '15m',
      [SYSTEM_SECURITY_WORKER_DETECTION_RULE_TUNING_ID]: '15m',
    });
  });
});

describe('enableWorkers', () => {
  it('enables each Worker with the perf schedule override when declared', async () => {
    const request = jest
      .fn()
      .mockImplementation(async ({ method, path }: { method: string; path: string }) => {
        if (method === 'GET' && path.includes('/security/roles/')) {
          return { data: {} };
        }
        if (method === 'GET' && path.includes('/security/service_account')) {
          return { data: { serviceAccounts: [] } };
        }
        if (method === 'POST' && path.includes('/security/service_account')) {
          return { data: { id: 'sa-1' } };
        }
        if (method === 'GET' && path.includes('/alertzero/workers')) {
          return {
            data: {
              workers: [
                { id: SYSTEM_SECURITY_WORKER_FLOOR_ALERT_TRIAGE_ID, settingsRevision: 2 },
                { id: SYSTEM_SECURITY_WORKER_FLOOR_ATTACK_DISCOVERY_ID, settingsRevision: null },
                { id: SYSTEM_SECURITY_WORKER_FORENSICS_ENDPOINT_ANALYSIS_ID, settingsRevision: 1 },
              ],
            },
          };
        }
        return { data: {} };
      });
    const kbn: KibanaRequester = { request: request as KibanaRequester['request'] };

    await enableWorkers({
      kbn,
      log: new ToolingLog(),
      workerIds: [
        SYSTEM_SECURITY_WORKER_FLOOR_ALERT_TRIAGE_ID,
        SYSTEM_SECURITY_WORKER_FLOOR_ATTACK_DISCOVERY_ID,
        SYSTEM_SECURITY_WORKER_FORENSICS_ENDPOINT_ANALYSIS_ID,
      ],
    });

    const patches = request.mock.calls
      .map(([args]) => args)
      .filter((args: { method: string }) => args.method === 'PATCH');
    expect(patches).toEqual([
      expect.objectContaining({
        body: {
          enabled: true,
          settingsRevision: 2,
          settings: { serviceAccountId: 'sa-1', scheduleInterval: '1m' },
        },
      }),
      expect.objectContaining({
        body: {
          enabled: true,
          settingsRevision: null,
          settings: { serviceAccountId: 'sa-1', scheduleInterval: '15m' },
        },
      }),
      expect.objectContaining({
        body: {
          enabled: true,
          settingsRevision: 1,
          settings: { serviceAccountId: 'sa-1' },
        },
      }),
    ]);
  });
});
