/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readContainerConfig } from './container';

describe('readContainerConfig', () => {
  it('requires an API key', () => {
    expect(() => readContainerConfig({})).toThrow('MOCK_LLM_API_KEY must be set');
  });

  it('listens on every interface and on the port Cloud Run assigns', () => {
    expect(readContainerConfig({ MOCK_LLM_API_KEY: 'key', PORT: '9000' })).toEqual({
      port: 9000,
      host: '0.0.0.0',
      latency: { p50Ms: 0, p95Ms: 0 },
      errorRate: 0,
      maxConcurrent: undefined,
      maxBodyBytes: 10 * 1024 * 1024,
      seed: undefined,
      apiKey: 'key',
    });
  });

  it('reads latency, error rate and capacity', () => {
    expect(
      readContainerConfig({
        MOCK_LLM_API_KEY: 'key',
        MOCK_LLM_LATENCY_P50: '2000',
        MOCK_LLM_LATENCY_P95: '8000',
        MOCK_LLM_ERROR_RATE: '0.05',
        MOCK_LLM_MAX_CONCURRENT: '200',
        MOCK_LLM_MAX_BODY_MB: '4',
      })
    ).toMatchObject({
      port: 8080,
      latency: { p50Ms: 2000, p95Ms: 8000 },
      errorRate: 0.05,
      maxConcurrent: 200,
      maxBodyBytes: 4 * 1024 * 1024,
    });
  });

  it('rejects values out of range', () => {
    expect(() =>
      readContainerConfig({ MOCK_LLM_API_KEY: 'key', MOCK_LLM_ERROR_RATE: '2' })
    ).toThrow('MOCK_LLM_ERROR_RATE must be a number from 0 to 1');
    expect(() =>
      readContainerConfig({
        MOCK_LLM_API_KEY: 'key',
        MOCK_LLM_LATENCY_P50: '5000',
        MOCK_LLM_LATENCY_P95: '1000',
      })
    ).toThrow('MOCK_LLM_LATENCY_P95 must be greater than or equal to');
  });
});
