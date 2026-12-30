/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Fs from 'fs';
import Os from 'os';
import Path from 'path';
import { FlagsReader } from '@kbn/dev-cli-runner';
import { readTrafficFlags } from './traffic_flags';

const read = (flags: Record<string, unknown>, env: NodeJS.ProcessEnv = {}) =>
  // The runner's flag parser gives every boolean flag a value.
  readTrafficFlags(new FlagsReader({ once: false, ...flags }), env);

describe('readTrafficFlags', () => {
  it('has defaults that produce varied data without any flag', () => {
    expect(read({})).toMatchObject({
      scenario: { id: 'ecommerce' },
      requestsPerInterval: 5,
      intervalMs: 5000,
      errorRate: 0.05,
      failureStoreRate: 0.02,
      rejectedRate: 0,
      once: false,
      durationMs: undefined,
      sources: [],
    });
  });

  it('reads rates, timings and sources', () => {
    expect(
      read({
        scenario: 'claims',
        rate: '20',
        interval: '0.5',
        'error-rate': '0.3',
        'rejected-rate': '1',
        duration: '60',
        seed: '9',
        once: true,
        source: ['a', 'b'],
      })
    ).toMatchObject({
      scenario: { id: 'claims' },
      requestsPerInterval: 20,
      intervalMs: 500,
      errorRate: 0.3,
      rejectedRate: 1,
      durationMs: 60000,
      seed: 9,
      once: true,
      sources: ['a', 'b'],
    });
  });

  it.each([
    [{ 'error-rate': '5' }, '--error-rate must be a number between 0 and 1'],
    [{ rate: '0' }, '--rate must be a whole number at least 1'],
    [{ rate: '1.5' }, '--rate must be a whole number at least 1'],
    [{ interval: 'soon' }, '--interval must be a number at least 0.1'],
    [{ scenario: 'bank' }, '--scenario "bank" is not one of ecommerce, claims, none'],
  ])('rejects %j', (flags, message) => {
    expect(() => read(flags)).toThrow(message);
  });

  it('takes the API key for an endpoint from the flag or the environment', () => {
    const endpoint = 'http://localhost:14318/sources/otlp/mine';

    expect(read({ endpoint, 'api-key': 'flag' })).toMatchObject({ endpoint, apiKey: 'flag' });
    expect(read({ endpoint }, { STREAMS_SOURCE_API_KEY: 'env' })).toMatchObject({ apiKey: 'env' });
    expect(() => read({ endpoint })).toThrow('--endpoint needs --api-key');
  });

  it('ignores an API key in the environment when no endpoint is given', () => {
    expect(read({}, { STREAMS_SOURCE_API_KEY: 'env' }).apiKey).toBeUndefined();
  });

  it('rejects an API key flag without an endpoint', () => {
    expect(() => read({ 'api-key': 'flag' })).toThrow('--api-key needs --endpoint');
  });

  it('rejects an endpoint together with source ids', () => {
    const endpoint = 'http://localhost:14318/sources/otlp/mine';

    expect(() => read({ endpoint, 'api-key': 'flag', source: ['mine'] })).toThrow(
      'Pass --endpoint or --source, not both'
    );
  });

  it('reads the signals to send, one or several', () => {
    expect(read({}).signals).toEqual([]);
    expect(read({ signal: 'traces' }).signals).toEqual(['traces']);
    expect(read({ signal: ['metrics', 'docs'] }).signals).toEqual(['metrics', 'docs']);
  });

  it('rejects a signal nothing generates', () => {
    expect(() => read({ signal: ['logs', 'profiles'] })).toThrow(
      '--signal "profiles" is not one of logs, metrics, traces, docs'
    );
  });

  describe('custom fields', () => {
    const directory = Fs.mkdtempSync(Path.join(Os.tmpdir(), 'streams-dev-fields-'));
    const writeFields = (content: string): string => {
      const path = Path.join(directory, `${Math.abs(content.length)}-${Date.now()}.yaml`);
      Fs.writeFileSync(path, content);
      return path;
    };

    afterAll(() => Fs.rmSync(directory, { recursive: true }));

    it('are not set without a flag', () => {
      expect(read({}).fields).toBeUndefined();
    });

    it('merge into the default scenario, or the one the file is based on', () => {
      const fields = writeFields('fields: [{ name: tenant, value: acme }]');
      const based = writeFields('base: claims\nfields: [{ name: tenant, value: acme }]');

      expect(read({ fields })).toMatchObject({
        scenario: { id: 'ecommerce' },
        fields: { fields: [{ name: 'tenant', value: 'acme' }], cases: [] },
      });
      expect(read({ fields: based }).scenario?.id).toBe('claims');
      expect(read({ fields: based, scenario: 'ecommerce' }).scenario?.id).toBe('ecommerce');
    });

    it('replace the scenario when the file is based on none', () => {
      const standalone = writeFields('base: none\nfields: [{ name: tenant, value: acme }]');

      expect(read({ fields: standalone }).scenario).toBeUndefined();
      expect(read({ fields: standalone, scenario: 'claims' }).scenario?.id).toBe('claims');
    });

    it('take constants from --field, alone or over a file', () => {
      const fields = writeFields('fields: [{ name: tenant, value: acme }]');

      expect(read({ field: 'build=42' }).fields?.fields).toEqual([{ name: 'build', value: 42 }]);
      expect(read({ fields, field: ['tenant=other', 'beta=true'] }).fields?.fields).toEqual([
        { name: 'tenant', value: 'other' },
        { name: 'beta', value: true },
      ]);
      expect(read({ scenario: 'none', field: 'build=42' }).scenario).toBeUndefined();
    });

    it('reject a base that is no scenario, and no scenario without fields', () => {
      const unknown = writeFields('base: bank\nfields: [{ name: tenant, value: acme }]');
      const empty = writeFields('base: none');

      expect(() => read({ fields: unknown })).toThrow(
        `\`base\` of ${unknown} "bank" is not one of ecommerce, claims, none`
      );
      expect(() => read({ fields: empty })).toThrow('pass --fields with at least one field');
      expect(() => read({ scenario: 'none' })).toThrow('pass --fields with at least one field');
    });
  });
});
