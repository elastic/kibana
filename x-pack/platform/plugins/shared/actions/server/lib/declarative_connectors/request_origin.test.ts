/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createRecordingAxiosClient } from '@kbn/connector-specs/src/lib/recording_axios_client';
import { executeDeclarativeRequest } from './execute_declarative_request';
import { getOriginConfig, getOriginError } from './request_origin';
import type { DeclarativeRequest } from './types';

const originConfig = getOriginConfig({
  type: 'object',
  properties: {
    prometheusUrl: { type: 'string', format: 'uri', meta: { validate: { allowedHosts: true } } },
    uncheckedUrl: { type: 'string', format: 'uri' },
    region: { type: 'string', enum: ['us-east-1', 'eu-west-1'] },
    unsafe: { type: 'string', enum: ['us-east-1', 'evil.example/#'] },
    freeText: { type: 'string' },
  },
});

describe('getOriginConfig', () => {
  it('takes only URLs checked against the allowed hosts, and enums that are safe in a hostname', () => {
    expect([...originConfig.urlFields]).toEqual(['baseUrl', 'prometheusUrl']);
    expect([...originConfig.hostValues]).toEqual([['region', ['us-east-1', 'eu-west-1']]]);
  });

  it.each(['a@b', 'a:80', 'a/b', 'a?b', 'a b', '-a', 'a-', 'a..b', '.a', '', '{{ x }}'])(
    'does not take an enum with "%s"',
    (value) => {
      expect(
        getOriginConfig({
          type: 'object',
          properties: { host: { type: 'string', enum: ['ok', value] } },
        }).hostValues.size
      ).toBe(0);
    }
  );
});

describe('getOriginError', () => {
  it.each([
    'https://api.example.com/{{ input.id }}',
    '{{ config.baseUrl }}/items',
    ' {{ config.prometheusUrl }} ',
    'https://logs.{{ config.region }}.amazonaws.com/{{ input.path }}',
  ])('allows %s', (url) => {
    expect(getOriginError(url, originConfig)).toBeUndefined();
  });

  it.each([
    '{{ input.url }}',
    '{{ config.uncheckedUrl }}/items',
    '{{ config.baseUrl | lower }}/items',
    'https://{{ input.host }}/',
    'https://logs.{{ input.region }}.amazonaws.com',
    'https://logs.{{ config.freeText }}.amazonaws.com',
    'https://logs.{{ config.unsafe }}.amazonaws.com',
    'https://logs.{{ config.region | lower }}.amazonaws.com',
    'https://{{ config.region }}.{{ input.x }}.com',
    '{{ config.region }}://example.com',
  ])('refuses %s', (url) => {
    expect(getOriginError(url, originConfig)).toContain('The origin must be fixed');
  });
});

describe('requests with an origin from config', () => {
  const send = async (request: Partial<DeclarativeRequest>, config: Record<string, unknown>) => {
    const { client, requests } = createRecordingAxiosClient({});
    await executeDeclarativeRequest({
      client,
      request: { method: 'GET', ...request },
      input: { id: '../../x@evil.example' },
      config,
      originConfig,
    });
    return requests[0].url;
  };

  it('uses another URL field, as a prefix or as the base URL', async () => {
    const config = { baseUrl: 'https://a.example', prometheusUrl: 'https://prom.example/tenant/' };
    await expect(send({ url: '{{ config.prometheusUrl }}/api/v1' }, config)).resolves.toBe(
      'https://prom.example/tenant/api/v1'
    );
    await expect(
      send({ baseUrl: '{{ config.prometheusUrl }}', path: '/api/v1' }, config)
    ).resolves.toBe('https://prom.example/tenant/api/v1');
  });

  it('fills an enum into the hostname', async () => {
    const url = 'https://logs.{{ config.region }}.amazonaws.com';
    const config = { region: 'eu-west-1' };
    await expect(send({ url: `${url}/a` }, config)).resolves.toBe(
      'https://logs.eu-west-1.amazonaws.com/a'
    );
    await expect(send({ baseUrl: url, path: 'a' }, config)).resolves.toBe(
      'https://logs.eu-west-1.amazonaws.com/a'
    );
  });

  it('keeps the input inside the path', async () => {
    const url = await send(
      { url: 'https://logs.{{ config.region }}.amazonaws.com/{{ input.id }}' },
      { region: 'eu-west-1' }
    );
    expect(new URL(url ?? '').host).toBe('logs.eu-west-1.amazonaws.com');
  });

  it('refuses a config value that is not in the enum', async () => {
    const url = 'https://logs.{{ config.region }}.amazonaws.com';
    for (const region of ['evil.example/', undefined]) {
      await expect(send({ url }, { region })).rejects.toThrow('must be one of its listed values');
    }
  });

  it('refuses a suffix that would extend the hostname, and fields that are not allowed', async () => {
    await expect(
      send({ url: '{{ config.prometheusUrl }}.evil.example' }, { prometheusUrl: 'https://a.b' })
    ).rejects.toThrow('must be followed by a URL path separator');
    await expect(
      send({ url: '{{ config.uncheckedUrl }}/a' }, { uncheckedUrl: 'https://a.b' })
    ).rejects.toThrow();
    await expect(
      send({ baseUrl: 'https://{{ config.freeText }}', path: '/a' }, { freeText: 'evil.example' })
    ).rejects.toThrow('config enums in the hostname');
  });
});
