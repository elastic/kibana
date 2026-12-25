/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  findExchange,
  getRequestKey,
  redactRecording,
  SEALED_PLACEHOLDER,
  toPathTemplate,
  type DistributorRecording,
  type RecordedExchange,
} from './recording';

const validate = (unitYaml: string, extra: Record<string, unknown> = {}): string =>
  JSON.stringify({ unit_yaml: unitYaml, ...extra });

const exchange = (overrides: Partial<RecordedExchange>): RecordedExchange => ({
  method: 'POST',
  pathTemplate: '/v1/units/validate',
  requestKey: getRequestKey(validate('sources: []')),
  status: 200,
  headers: {},
  body: '{"valid":true}',
  ...overrides,
});

describe('toPathTemplate', () => {
  it.each([
    { method: 'PUT', path: '/v1/units/default', expected: '/v1/units/{id}' },
    { method: 'PUT', path: '/v1/units/two-es-es-failures-w2-4f1a9c', expected: '/v1/units/{id}' },
    { method: 'POST', path: '/v1/units/validate', expected: '/v1/units/validate' },
    { method: 'GET', path: '/v1/components', expected: '/v1/components' },
  ])('maps $method $path to $expected', ({ method, path, expected }) => {
    expect(toPathTemplate({ method, path })).toBe(expected);
  });
});

describe('getRequestKey', () => {
  it('is empty for a request with no body', () => {
    expect(getRequestKey(undefined)).toBe('');
    expect(getRequestKey('')).toBe('');
  });

  it('does not depend on the order of the keys', () => {
    expect(getRequestKey('{"a":1,"b":{"c":2,"d":3}}')).toBe(
      getRequestKey('{"b":{"d":3,"c":2},"a":1}')
    );
  });

  it('ignores the fields that change on every run', () => {
    const first = validate('sources: []', {
      config_hash: 'aaa',
      credentials: [{ name: 'key', ciphertext: 'nonce-1' }],
    });
    const second = validate('sources: []', {
      config_hash: 'bbb',
      credentials: [{ name: 'key', ciphertext: 'nonce-2' }],
    });

    expect(getRequestKey(first)).toBe(getRequestKey(second));
  });

  it('changes when the unit changes', () => {
    expect(getRequestKey(validate('sources: []'))).not.toBe(
      getRequestKey(validate('sources: [a]'))
    );
  });

  it('keeps a body that is not JSON as text', () => {
    expect(getRequestKey('not json')).not.toBe('');
    expect(getRequestKey('not json')).toBe(getRequestKey('not json'));
  });
});

describe('redactRecording', () => {
  const compiled = (sealed: string): string =>
    JSON.stringify({
      compiled_config: `config:\n  - name: api_key\n    sealed: ${sealed}\n  - name: index`,
    });

  it('replaces every sealed credential and keeps the rest of the answer', () => {
    const recording: DistributorRecording = {
      version: 1,
      exchanges: [
        exchange({
          body: compiled('v1.20261218_182209_5ccd0c97.c0ZneFHrcLtUuiSc.ZLZtrk_MTtGfI93'),
        }),
      ],
    };

    expect(redactRecording(recording).exchanges[0].body).toBe(
      compiled(SEALED_PLACEHOLDER.replace('sealed: ', ''))
    );
  });

  it('leaves a recording without sealed credentials as it is', () => {
    const recording: DistributorRecording = { version: 1, exchanges: [exchange({})] };

    expect(redactRecording(recording)).toStrictEqual(recording);
  });
});

describe('findExchange', () => {
  const recording: DistributorRecording = {
    version: 1,
    exchanges: [
      exchange({}),
      exchange({ method: 'PUT', pathTemplate: '/v1/units/{id}', requestKey: 'put-key', body: '' }),
    ],
  };

  it('finds the recorded answer for the same request', () => {
    const { exchange: found } = findExchange(recording, {
      method: 'POST',
      path: '/v1/units/validate',
      body: validate('sources: []', { config_hash: 'other' }),
    });

    expect(found).toBe(recording.exchanges[0]);
  });

  it('finds a PUT for a unit id it never saw, when the key matches', () => {
    const { exchange: found } = findExchange(
      {
        ...recording,
        exchanges: [
          exchange({
            method: 'PUT',
            pathTemplate: '/v1/units/{id}',
            requestKey: getRequestKey('{"unit_yaml":"x"}'),
          }),
        ],
      },
      { method: 'PUT', path: '/v1/units/run-unique-id', body: '{"unit_yaml":"x"}' }
    );

    expect(found).toBeDefined();
  });

  it('returns no exchange, with the template and the key, for an unrecorded unit', () => {
    const lookup = findExchange(recording, {
      method: 'POST',
      path: '/v1/units/validate',
      body: validate('sources: [other]'),
    });

    expect(lookup.exchange).toBeUndefined();
    expect(lookup.pathTemplate).toBe('/v1/units/validate');
    expect(lookup.requestKey).toBe(getRequestKey(validate('sources: [other]')));
  });
});
