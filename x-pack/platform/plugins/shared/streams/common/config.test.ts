/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { configSchema } from './config';

const baseConfig = { canvas: {}, preconfigured: {}, workers: { patternExtraction: {} } };

describe('configSchema preview', () => {
  it('leaves the preview URL unset by default', () => {
    expect(configSchema.validate(baseConfig).preview).toEqual({});
  });

  it('accepts an http or https preview URL', () => {
    const url =
      'https://streams-pipeline-preview-service.streams-pipeline-preview.svc.cluster.local';

    expect(configSchema.validate({ ...baseConfig, preview: { url } }).preview).toEqual({ url });
    expect(
      configSchema.validate({ ...baseConfig, preview: { url: 'http://localhost:18444' } }).preview
    ).toEqual({ url: 'http://localhost:18444' });
  });

  it('rejects a preview URL that is not an http or https URL', () => {
    expect(() => configSchema.validate({ ...baseConfig, preview: { url: 'not a url' } })).toThrow();
    expect(() =>
      configSchema.validate({ ...baseConfig, preview: { url: 'ftp://preview.example' } })
    ).toThrow();
  });

  it('has no certificate settings of its own', () => {
    expect(() =>
      configSchema.validate({ ...baseConfig, preview: { ssl: { certificate: '/tmp/client.crt' } } })
    ).toThrow();
  });
});
