/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IBasePath } from '@kbn/core-http-browser';
import { buildExternalSourceWebhookUrl } from './build_external_source_webhook_url';

const createBasePath = ({
  current,
  serverBasePath,
  publicBaseUrl,
}: {
  current: string;
  serverBasePath: string;
  publicBaseUrl?: string;
}): IBasePath => ({
  get: () => current,
  prepend: (url) => `${current}${url}`,
  remove: (url) => url,
  serverBasePath,
  assetsHrefBase: serverBasePath,
  publicBaseUrl,
});

describe('buildExternalSourceWebhookUrl', () => {
  const params = {
    origin: 'http://localhost:5601',
    type: 'datadog',
    connectorId: 'abc/1',
  } as const;

  it('builds the URL on the public base URL when it is set', () => {
    const basePath = createBasePath({
      current: '',
      serverBasePath: '',
      publicBaseUrl: 'https://kibana.example.com',
    });

    expect(buildExternalSourceWebhookUrl({ ...params, basePath })).toBe(
      'https://kibana.example.com/api/actions/events/.datadog/abc%2F1'
    );
  });

  it('falls back to the page origin and the server base path without a public base URL', () => {
    const basePath = createBasePath({ current: '/prefix', serverBasePath: '/prefix' });

    expect(buildExternalSourceWebhookUrl({ ...params, basePath })).toBe(
      'http://localhost:5601/prefix/api/actions/events/.datadog/abc%2F1'
    );
  });

  it('treats a public base URL of "/" as not set', () => {
    const basePath = createBasePath({ current: '', serverBasePath: '', publicBaseUrl: '/' });

    expect(buildExternalSourceWebhookUrl({ ...params, basePath })).toBe(
      'http://localhost:5601/api/actions/events/.datadog/abc%2F1'
    );
  });

  it('includes the space of the current page', () => {
    const basePath = createBasePath({
      current: '/s/team',
      serverBasePath: '',
      publicBaseUrl: 'https://kibana.example.com',
    });

    expect(buildExternalSourceWebhookUrl({ ...params, basePath })).toBe(
      'https://kibana.example.com/s/team/api/actions/events/.datadog/abc%2F1'
    );
  });
});
