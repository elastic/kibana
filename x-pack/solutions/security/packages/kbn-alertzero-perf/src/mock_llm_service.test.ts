/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildDeployArgs, getMockLlmServiceName, toCloudRunSecretRef } from './mock_llm_service';

describe('getMockLlmServiceName', () => {
  it('derives the service name from the run id', () => {
    expect(getMockLlmServiceName('az-perf-20261211-172255')).toBe(
      'az-perf-20261211-172255-mock-llm'
    );
  });

  it('refuses run ids that make an invalid service name', () => {
    expect(() => getMockLlmServiceName('Az_Perf')).toThrow('valid Cloud Run service name');
    expect(() => getMockLlmServiceName('a'.repeat(41))).toThrow('valid Cloud Run service name');
  });
});

describe('toCloudRunSecretRef', () => {
  it('turns a secret version resource name into the form Cloud Run takes', () => {
    expect(toCloudRunSecretRef('projects/123456789012/secrets/mock-key/versions/7')).toBe(
      'projects/123456789012/secrets/mock-key:7'
    );
  });

  it('refuses a secret without a pinned version', () => {
    expect(() => toCloudRunSecretRef('projects/1/secrets/mock-key')).toThrow(
      'not a secret version resource name'
    );
  });
});

describe('buildDeployArgs', () => {
  const args = buildDeployArgs({
    name: 'az-perf-20261211-172255-mock-llm',
    gcpProject: 'sec-eng-prod',
    region: 'us-central1',
    image: 'us-central1-docker.pkg.dev/sec-eng-prod/repo/mock:1',
    serviceAccount: 'alertzero-mock-llm@sec-eng-prod.iam.gserviceaccount.com',
    apiKeySecretVersion: 'projects/1/secrets/mock-key/versions/7',
    labels: { team: 'alertzero-common-layer', alertzero_perf_run: 'az-perf-20261211-172255' },
    latency: { p50Ms: 2000, p95Ms: 8000 },
  });

  it('runs as its own service account, on one instance, with the key from the pinned version', () => {
    expect(args).toEqual(
      expect.arrayContaining([
        '--service-account=alertzero-mock-llm@sec-eng-prod.iam.gserviceaccount.com',
        '--max-instances=1',
        '--set-secrets=MOCK_LLM_API_KEY=projects/1/secrets/mock-key:7',
        '--set-env-vars=MOCK_LLM_LATENCY_P50=2000,MOCK_LLM_LATENCY_P95=8000,MOCK_LLM_SEED=0',
        '--labels=team=alertzero-common-layer,alertzero_perf_run=az-perf-20261211-172255',
      ])
    );
  });

  it('never passes the API key itself on the command line', () => {
    expect(args.join(' ')).not.toMatch(/MOCK_LLM_API_KEY=[^p]/);
  });
});
