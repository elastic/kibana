/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import { getAssetsHrefBase, getCdnState, type CdnStaticAssets } from './cdn_fallback';

const createStaticAssets = (usingCdn: boolean): jest.Mocked<CdnStaticAssets> => ({
  isUsingCdn: jest.fn().mockReturnValue(usingCdn),
  getHrefBase: jest.fn().mockReturnValue(usingCdn ? 'https://cdn.example.com/sha' : '/base/sha'),
  getKibanaHrefBase: jest.fn().mockReturnValue('/base/sha'),
});

const createRequest = (cookie?: string) =>
  httpServerMock.createKibanaRequest({ headers: cookie ? { cookie } : {} });

describe('getCdnState', () => {
  it('returns undefined when no CDN is configured', () => {
    expect(
      getCdnState({
        staticAssets: createStaticAssets(false),
        serverBasePath: '/base',
        request: createRequest('kbnCdnFallback=1'),
      })
    ).toBeUndefined();
  });

  it('returns the CDN and Kibana href bases', () => {
    expect(
      getCdnState({
        staticAssets: createStaticAssets(true),
        serverBasePath: '/base',
        request: createRequest(),
      })
    ).toEqual({
      hrefBase: 'https://cdn.example.com/sha',
      fallbackHrefBase: '/base/sha',
      fallbackCookie: { name: 'kbnCdnFallback', path: '/base' },
      fallbackActive: false,
    });
  });

  it('scopes the cookie to the root path when there is no server base path', () => {
    const cdn = getCdnState({
      staticAssets: createStaticAssets(true),
      serverBasePath: '',
      request: createRequest(),
    });
    expect(cdn?.fallbackCookie.path).toBe('/');
  });

  it.each([
    ['kbnCdnFallback=1', true],
    ['sid=abc; kbnCdnFallback=1', true],
    ['kbnCdnFallback=0', false],
    ['otherCookie=1', false],
  ])('with the cookie header `%s`, fallbackActive is %s', (cookie, fallbackActive) => {
    const cdn = getCdnState({
      staticAssets: createStaticAssets(true),
      serverBasePath: '/base',
      request: createRequest(cookie),
    });
    expect(cdn?.fallbackActive).toBe(fallbackActive);
  });
});

describe('getAssetsHrefBase', () => {
  it('returns the href base of the static assets when no CDN is configured', () => {
    expect(getAssetsHrefBase(createStaticAssets(false), undefined)).toBe('/base/sha');
  });

  it.each([
    [false, 'https://cdn.example.com/sha'],
    [true, '/base/sha'],
  ])('when fallbackActive is %s, returns %s', (fallbackActive, expected) => {
    const staticAssets = createStaticAssets(true);
    const cdn = getCdnState({
      staticAssets,
      serverBasePath: '/base',
      request: createRequest(fallbackActive ? 'kbnCdnFallback=1' : undefined),
    });
    expect(getAssetsHrefBase(staticAssets, cdn)).toBe(expected);
  });
});
