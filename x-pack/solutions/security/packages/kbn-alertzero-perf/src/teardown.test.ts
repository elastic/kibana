/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolingLog } from '@kbn/tooling-log';
import type { CloudProjectsClient } from './cloud_projects';
import { destroySecretVersion } from './gcp_secrets';
import { cancelGeneve, invalidateGeneveApiKeys } from './geneve';
import type { RunManifest } from './manifest';
import { deleteMockLlm } from './mock_llm_service';
import { tearDown } from './teardown';

jest.mock('./auth', () => ({
  resolveTargetAuth: jest.fn().mockResolvedValue({ es: { Authorization: 'ApiKey admin' } }),
}));
jest.mock('./gcp_secrets', () => ({ destroySecretVersion: jest.fn() }));
jest.mock('./geneve', () => ({ cancelGeneve: jest.fn(), invalidateGeneveApiKeys: jest.fn() }));
jest.mock('./mock_llm_service', () => ({ deleteMockLlm: jest.fn() }));

const manifest: RunManifest = {
  runId: 'az-perf-1',
  createdAt: '2026-12-17T00:00:00.000Z',
  project: { kind: 'existing', kibanaUrl: 'https://kb.example', esUrl: 'https://es.example' },
  llm: {
    mode: 'mock',
    mockService: {
      name: 'mock-az-perf-1',
      gcpProject: 'gcp',
      region: 'us-central1',
      image: 'image',
      apiKeySecretVersion: 'projects/p/secrets/mock/versions/1',
      latencyP50Ms: 0,
      latencyP95Ms: 0,
    },
  },
  load: {
    startedAt: '2026-12-17T00:00:00.000Z',
    triggersPerSecond: 1,
    finishWithin: '1h',
    apiKeySecret: 'projects/p/secrets/geneve/versions/1',
    obcRemote: 'remote',
    executionId: 'exec-1',
  },
  workers: [],
};

const getCloud = () => ({}) as CloudProjectsClient;

describe('tearDown', () => {
  beforeEach(() => jest.clearAllMocks());

  it('records the steps that succeed and reports the ones that fail', async () => {
    jest.mocked(invalidateGeneveApiKeys).mockRejectedValueOnce(new Error('boom'));
    const tornDown = new Set<string>();

    const failed = await tearDown({ manifest, tornDown, getCloud, log: new ToolingLog() });

    expect(failed).toEqual(['Invalidating the Geneve API key']);
    expect([...tornDown]).toEqual([
      'geneve-execution',
      'geneve-key-secret',
      'mock-service',
      'mock-key-secret',
    ]);
  });

  it('retries only the steps that have not succeeded', async () => {
    const tornDown = new Set([
      'geneve-execution',
      'geneve-key-secret',
      'mock-service',
      'mock-key-secret',
    ]);

    const failed = await tearDown({ manifest, tornDown, getCloud, log: new ToolingLog() });

    expect(failed).toEqual([]);
    expect(invalidateGeneveApiKeys).toHaveBeenCalledTimes(1);
    expect(tornDown.has('geneve-key')).toBe(true);
    expect(cancelGeneve).not.toHaveBeenCalled();
    expect(destroySecretVersion).not.toHaveBeenCalled();
    expect(deleteMockLlm).not.toHaveBeenCalled();
  });
});
