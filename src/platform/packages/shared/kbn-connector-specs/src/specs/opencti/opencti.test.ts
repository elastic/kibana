/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Opencti } from './opencti';
import {
  ctx,
  GRAPHQL_URL,
  gqlError,
  ok,
  post,
  resetMocksAroundEachTest,
  sent,
} from './test_helpers';

describe('OpenCTI connector spec', () => {
  resetMocksAroundEachTest();

  it('ships for Agent Builder and Workflows in technical preview with an enterprise license', () => {
    expect(Opencti.metadata).toMatchObject({
      id: '.opencti',
      displayName: 'OpenCTI',
      minimumLicense: 'enterprise',
      isTechnicalPreview: true,
    });
    expect([...Opencti.metadata.supportedFeatureIds].sort()).toEqual(['agentBuilder', 'workflows']);
  });

  it('authenticates with a bearer token and an optional CA, and keeps no secret in config', () => {
    expect(Opencti.auth?.types).toEqual([
      expect.objectContaining({ type: 'bearer_with_tls', isRecommended: true }),
    ]);
    expect(Object.keys(Opencti.schema?.shape ?? {})).toEqual(['url']);
  });

  it('keeps indicator updates, deletes and label removal away from agents and gives every action a scope', () => {
    const exposure = Object.fromEntries(
      Object.entries(Opencti.actions).map(([name, action]) => [
        name,
        [action.isTool ?? false, action.scope],
      ])
    );
    expect(exposure).toEqual({
      createIndicator: [true, 'destroy'],
      getIndicators: [true, 'read'],
      updateIndicator: [false, 'destroy'],
      createObservable: [true, 'destroy'],
      getObservables: [true, 'read'],
      updateObservable: [true, 'destroy'],
      listLabels: [true, 'read'],
      listMarkingDefinitions: [true, 'read'],
      addLabel: [true, 'write'],
      removeLabel: [false, 'destroy'],
      deleteObject: [false, 'destroy'],
    });
  });

  describe('config url', () => {
    const parse = (url: string) => Opencti.schema?.safeParse({ url }).success;

    it.each([
      'https://opencti.example.com',
      'https://opencti.example.com/',
      'https://opencti.example.com:8443',
      'https://example.com/opencti',
    ])('accepts %s', (url) => {
      expect(parse(url)).toBe(true);
    });

    it.each([
      ['http', 'http://opencti.example.com'],
      ['a query', 'https://opencti.example.com/?x=1'],
      ['a fragment', 'https://opencti.example.com/#graphql'],
      ['a bare query mark', 'https://opencti.example.com/?'],
      ['a user name and password', 'https://user:pass@opencti.example.com'],
      ['a user name', 'https://user@opencti.example.com'],
      ['an address over 2048 characters', `https://opencti.example.com/${'a'.repeat(2048)}`],
      ['no address', ''],
    ])('refuses %s', (_title, url) => {
      expect(parse(url)).toBe(false);
    });

    it('refuses unknown config keys', () => {
      expect(
        Opencti.schema?.safeParse({ url: 'https://opencti.example.com', token: 'x' }).success
      ).toBe(false);
    });

    it('asks for the address to be checked against the allowed hosts when the connector is saved', () => {
      const { url } = (Opencti.schema as unknown as { shape: { url: { meta: () => unknown } } })
        .shape;
      expect(url.meta()).toMatchObject({ validate: { allowedHosts: true } });
    });
  });

  describe('test', () => {
    it('is enabled and reports the version and the user of the token', async () => {
      post.mockResolvedValueOnce(
        ok({
          about: { version: '7.261210.0' },
          me: { id: '5292265e-16fa-4f0d-a246-127a8c801508', name: 'kibana-connector' },
        })
      );
      expect(Opencti.test.enabled).toBe(true);
      await expect(Opencti.test.handler(ctx)).resolves.toEqual({
        message: 'Connected to OpenCTI 7.261210.0 as kibana-connector',
        version: '7.261210.0',
        user: 'kibana-connector',
        userId: '5292265e-16fa-4f0d-a246-127a8c801508',
      });
      expect(post).toHaveBeenCalledTimes(1);
      expect(sent(0).url).toBe(GRAPHQL_URL);
      expect(sent(0).query).toContain('about { version }');
      expect(sent(0).query).toContain('me { id name }');
    });

    it('fails on a rejected token, which OpenCTI answers with HTTP 200', async () => {
      post.mockResolvedValueOnce(gqlError('You must be logged in to do this.', 'AUTH_REQUIRED'));
      await expect(Opencti.test.handler(ctx)).rejects.toThrow(
        'test failed (AUTH_REQUIRED): You must be logged in to do this.'
      );
    });

    it('fails on an HTML page answered with HTTP 200', async () => {
      post.mockResolvedValueOnce({ status: 200, data: '<html>sign in</html>' });
      await expect(Opencti.test.handler(ctx)).rejects.toThrow();
    });
  });
});
