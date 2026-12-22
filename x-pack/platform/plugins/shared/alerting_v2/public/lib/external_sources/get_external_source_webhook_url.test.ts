/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getExternalSourceWebhookUrl } from './get_external_source_webhook_url';

const CONNECTOR_ID = 'connector-1';

interface BasePathOptions {
  current?: string;
  serverBasePath?: string;
  publicBaseUrl?: string;
}

const getUrl = ({ current = '', serverBasePath = '', publicBaseUrl }: BasePathOptions) =>
  getExternalSourceWebhookUrl({
    type: 'datadog',
    connectorId: CONNECTOR_ID,
    basePath: { get: () => current, serverBasePath, publicBaseUrl },
  });

describe('getExternalSourceWebhookUrl', () => {
  describe('with a public base URL', () => {
    it('builds the inbound events URL on it', () => {
      expect(getUrl({ publicBaseUrl: 'https://kibana.example.com' })).toEqual({
        url: 'https://kibana.example.com/api/actions/events/.datadog/connector-1',
        isPublicBaseUrlConfigured: true,
      });
    });

    it('keeps the path of the public base URL', () => {
      expect(getUrl({ publicBaseUrl: 'https://example.com/kibana' }).url).toBe(
        'https://example.com/kibana/api/actions/events/.datadog/connector-1'
      );
    });

    it('adds the space prefix outside the default space', () => {
      expect(
        getUrl({ current: '/s/marketing', publicBaseUrl: 'https://kibana.example.com' }).url
      ).toBe('https://kibana.example.com/s/marketing/api/actions/events/.datadog/connector-1');
    });
  });

  describe.each([
    ['unset', undefined],
    ['empty', ''],
    ['the root path', '/'],
  ])('when the public base URL is %s', (_label, publicBaseUrl) => {
    it('returns a relative path and flags the missing public base URL', () => {
      expect(getUrl({ publicBaseUrl })).toEqual({
        url: '/api/actions/events/.datadog/connector-1',
        isPublicBaseUrlConfigured: false,
      });
    });

    it('adds the space prefix to the relative path', () => {
      expect(getUrl({ current: '/s/team', publicBaseUrl }).url).toBe(
        '/s/team/api/actions/events/.datadog/connector-1'
      );
    });

    it('keeps the server base path in the relative path', () => {
      expect(getUrl({ current: '/abc', serverBasePath: '/abc', publicBaseUrl }).url).toBe(
        '/abc/api/actions/events/.datadog/connector-1'
      );
    });

    it('puts the space prefix after the server base path', () => {
      expect(getUrl({ current: '/abc/s/team', serverBasePath: '/abc', publicBaseUrl }).url).toBe(
        '/abc/s/team/api/actions/events/.datadog/connector-1'
      );
    });
  });

  it('does not add the server base path to the public base URL', () => {
    expect(
      getUrl({
        current: '/abc',
        serverBasePath: '/abc',
        publicBaseUrl: 'https://kibana.example.com/abc',
      }).url
    ).toBe('https://kibana.example.com/abc/api/actions/events/.datadog/connector-1');
  });

  it('encodes the connector id', () => {
    const { url } = getExternalSourceWebhookUrl({
      type: 'datadog',
      connectorId: 'a/b c',
      basePath: { get: () => '', serverBasePath: '', publicBaseUrl: undefined },
    });

    expect(url).toBe('/api/actions/events/.datadog/a%2Fb%20c');
  });
});
