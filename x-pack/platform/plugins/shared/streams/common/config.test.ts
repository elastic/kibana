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

  it('leaves the WII issuer base URL unset by default and accepts only https', () => {
    expect(configSchema.validate(baseConfig).wii).toEqual({});
    expect(
      configSchema.validate({ ...baseConfig, wii: { issuerBaseUrl: 'https://wii.example' } }).wii
    ).toEqual({ issuerBaseUrl: 'https://wii.example' });
    expect(() =>
      configSchema.validate({ ...baseConfig, wii: { issuerBaseUrl: 'http://wii.example' } })
    ).toThrow();
  });

  it.each([
    'https://user:pass@issuer.example',
    'https://issuer.example/base?deployment=dev',
    'https://issuer.example/base#x',
    'https://issuer.example/base?',
    'https://issuer.example/base#',
    'https://@issuer.example/base',
    'https://:@issuer.example/base',
  ])('rejects the WII issuer base URL %s', (issuerBaseUrl) => {
    expect(() => configSchema.validate({ ...baseConfig, wii: { issuerBaseUrl } })).toThrow(
      /issuerBaseUrl/
    );
  });

  it.each(['https://d225kmthjy2fuf.cloudfront.net', 'https://issuer.example/base/'])(
    'accepts the WII issuer base URL %s',
    (issuerBaseUrl) => {
      expect(configSchema.validate({ ...baseConfig, wii: { issuerBaseUrl } }).wii).toEqual({
        issuerBaseUrl,
      });
    }
  );

  it('has no certificate settings of its own', () => {
    expect(() =>
      configSchema.validate({ ...baseConfig, preview: { ssl: { certificate: '/tmp/client.crt' } } })
    ).toThrow();
  });
});
