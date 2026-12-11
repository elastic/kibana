/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ENV, readExistingTarget, readResultsStore, requireEnv } from './config';

describe('readExistingTarget', () => {
  it('is undefined when neither URL is set', () => {
    expect(readExistingTarget(undefined, undefined)).toBeUndefined();
  });

  it('describes the target when both URLs are set', () => {
    expect(readExistingTarget('http://localhost:5601', 'http://localhost:9200')).toEqual({
      kind: 'existing',
      kibanaUrl: 'http://localhost:5601',
      esUrl: 'http://localhost:9200',
    });
  });

  it('needs both URLs', () => {
    expect(() => readExistingTarget('http://localhost:5601', undefined)).toThrow(
      '--kibana-url and --es-url must be set together'
    );
  });

  it('rejects a value that is not a URL', () => {
    expect(() => readExistingTarget('localhost:5601x', 'nope')).toThrow('is not a URL');
  });
});

describe('requireEnv', () => {
  it('names the missing variable', () => {
    expect(() => requireEnv(ENV.cloudApiKey, {})).toThrow(
      'ALERTZERO_PERF_CLOUD_API_KEY must be set'
    );
  });
});

describe('readResultsStore', () => {
  it('is undefined without a results URL', () => {
    expect(readResultsStore({})).toBeUndefined();
  });

  it('needs an API key when a results URL is set', () => {
    expect(() => readResultsStore({ [ENV.resultsUrl]: 'https://results.example.com' })).toThrow(
      'ALERTZERO_PERF_RESULTS_API_KEY must be set'
    );
  });
});
