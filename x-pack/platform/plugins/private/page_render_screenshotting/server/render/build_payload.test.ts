/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import { securityServiceMock } from '@kbn/core-security-server-mocks';
import type { PdfScreenshotOptions, PngScreenshotOptions } from '@kbn/screenshotting-plugin/server';
import { RenderTooLargeError } from '@kbn/reporting-common';
import { buildRenderPageRequest, withCaptureOrigin } from './build_payload';

const REDIRECT_URL = 'http://localhost:5601/app/reportingRedirect?forceNow=2026-01-01';
const LOCATOR_CONTEXT = {
  __REPORTING_REDIRECT_LOCATOR_STORE_KEY__: {
    id: 'DASHBOARD_APP_LOCATOR',
    version: '9.6.0',
    params: { dashboardId: 'abc' },
  },
};

const taskInstanceFields = { retryAt: null, startedAt: null };

function pdfOptions(overrides: Partial<PdfScreenshotOptions> = {}): PdfScreenshotOptions {
  return {
    format: 'pdf',
    title: 'My dashboard',
    browserTimezone: 'UTC',
    layout: { id: 'print' },
    urls: [[REDIRECT_URL, LOCATOR_CONTEXT]],
    taskInstanceFields,
    ...overrides,
  };
}

function pngOptions(overrides: Partial<PngScreenshotOptions> = {}): PngScreenshotOptions {
  return {
    format: 'png',
    browserTimezone: 'UTC',
    urls: [[REDIRECT_URL, LOCATOR_CONTEXT]],
    taskInstanceFields,
    ...overrides,
  };
}

describe('withCaptureOrigin', () => {
  it('swaps the origin while preserving path, query and hash', () => {
    expect(
      withCaptureOrigin(
        'https://localhost:5601/app/reportingRedirect?forceNow=2026-01-01#/view/abc',
        'https://my-project.kb.eu-west-1.aws.qa.elastic.cloud'
      )
    ).toBe(
      'https://my-project.kb.eu-west-1.aws.qa.elastic.cloud/app/reportingRedirect?forceNow=2026-01-01#/view/abc'
    );
  });

  it('ignores any path on captureBaseUrl and uses only its origin', () => {
    expect(withCaptureOrigin('https://localhost:5601/app/x', 'https://kb.example.com/base')).toBe(
      'https://kb.example.com/app/x'
    );
  });

  it('returns the url untouched when captureBaseUrl is unset', () => {
    expect(withCaptureOrigin(REDIRECT_URL, undefined)).toBe(REDIRECT_URL);
  });

  it('returns the url untouched when either value is unparseable', () => {
    expect(withCaptureOrigin(REDIRECT_URL, 'not a url')).toBe(REDIRECT_URL);
    expect(withCaptureOrigin('not a url', 'https://kb.example.com')).toBe('not a url');
  });

  it('swaps in an internal serverless origin', () => {
    expect(
      withCaptureOrigin(
        'https://localhost:5601/app/reportingRedirect?forceNow=2026-01-01',
        'https://8b1c4f2e9a7d43c6b05e1f8a2d6c9e34.kb.eu-west-1.aws.internal.qa.elastic.cloud'
      )
    ).toBe(
      'https://8b1c4f2e9a7d43c6b05e1f8a2d6c9e34.kb.eu-west-1.aws.internal.qa.elastic.cloud/app/reportingRedirect?forceNow=2026-01-01'
    );
  });
});

describe('buildRenderPageRequest', () => {
  const security = securityServiceMock.createStart();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('rewrites the capture url origin to captureBaseUrl when provided', () => {
    const payload = buildRenderPageRequest(
      pdfOptions(),
      security,
      'https://my-project.kb.eu-west-1.aws.qa.elastic.cloud'
    );

    expect(payload.url).toBe(
      'https://my-project.kb.eu-west-1.aws.qa.elastic.cloud/app/reportingRedirect?forceNow=2026-01-01'
    );
  });

  it('carries the url and the locator/layout context through onNewDocumentScripts', () => {
    const payload = buildRenderPageRequest(pdfOptions(), security);

    expect(payload.url).toBe(REDIRECT_URL);
    expect(payload.onNewDocumentScripts).toHaveLength(2);
    expect(payload.onNewDocumentScripts![0]).toContain('__KBN_SCREENSHOT_MODE_ENABLED_KEY__');
    expect(payload.onNewDocumentScripts![1]).toContain('__KBN_SCREENSHOT_CONTEXT__');
    expect(payload.onNewDocumentScripts![1]).toContain('DASHBOARD_APP_LOCATOR');
    expect(payload.onNewDocumentScripts![1]).toContain('"layout":"print"');
  });

  it('maps pdf print layout to pdf.mode "print" with no css injected', () => {
    const payload = buildRenderPageRequest(pdfOptions({ layout: { id: 'print' } }), security);

    expect(payload.output?.format).toBe('pdf');
    expect(payload.pdf).toEqual({ mode: 'print', title: 'My dashboard' });
    expect(payload.css).toBeUndefined();
  });

  it('maps pdf preserve_layout to pdf.mode "viewport" with the preserve-layout css injected', () => {
    const payload = buildRenderPageRequest(
      pdfOptions({ layout: { id: 'preserve_layout' } }),
      security
    );

    expect(payload.pdf).toEqual({
      mode: 'viewport',
      title: 'My dashboard',
      contentSelector: '[data-shared-items-container]',
    });
    expect(payload.css).toContain('hide-for-sharing');
  });

  it('always sends preserve_layout css for png, with no banner and no pdf.mode', () => {
    const payload = buildRenderPageRequest(pngOptions(), security);

    expect(payload.output?.format).toBe('png');
    expect(payload.css).toContain('hide-for-sharing');
    expect(payload.pdf).toEqual({ contentSelector: '[data-shared-items-container]' });
  });

  describe('viewport and zoom', () => {
    const preserveLayout = (width: number, height: number) => ({
      id: 'preserve_layout' as const,
      dimensions: { width, height },
    });

    it('lays a preserve_layout pdf out at the measured width, at zoom 2, in device pixels', () => {
      const payload = buildRenderPageRequest(
        pdfOptions({ layout: preserveLayout(1600, 900) }),
        security
      );

      expect(payload.browser?.viewport).toEqual({
        width: 1600,
        height: 1200,
        deviceScaleFactor: 2,
      });
      expect(payload.output?.scale).toBe('device');
    });

    it('sizes a png and a canvas capture the same way', () => {
      const png = buildRenderPageRequest(
        pngOptions({ layout: preserveLayout(1600, 900) }),
        security
      );
      const canvas = buildRenderPageRequest(
        pdfOptions({ layout: { id: 'canvas', dimensions: { width: 1600, height: 900 } } }),
        security
      );

      for (const payload of [png, canvas]) {
        expect(payload.browser?.viewport).toEqual({
          width: 1600,
          height: 1200,
          deviceScaleFactor: 2,
        });
        expect(payload.output?.scale).toBe('device');
      }
    });

    it('keeps a wide browser width rather than the fixed fallback', () => {
      const payload = buildRenderPageRequest(
        pngOptions({ layout: preserveLayout(3440, 1000) }),
        security
      );

      expect(payload.browser?.viewport?.width).toBe(3440);
      expect(payload.browser?.viewport?.deviceScaleFactor).toBe(2);
    });

    it('caps the width at 7680px and decides the zoom on the capped size', () => {
      // 14400 x 400 capped to 7680 x 400 is 12.3Mpx at zoom 2, within the zoom-2 budget.
      const wide = buildRenderPageRequest(
        pngOptions({ layout: preserveLayout(14400, 400) }),
        security
      );
      // 7680 x 1000 at zoom 2 is 30.7Mpx, over it.
      const wideAndTall = buildRenderPageRequest(
        pngOptions({ layout: preserveLayout(14400, 1000) }),
        security
      );

      expect(wide.browser?.viewport).toEqual({ width: 7680, height: 1200, deviceScaleFactor: 2 });
      expect(wideAndTall.browser?.viewport).toEqual({
        width: 7680,
        height: 1200,
        deviceScaleFactor: 1,
      });
    });

    it('renders a capped capture that fits the output pixel budget', () => {
      // 14400 x 13000 lays out at 7680 x 13000: 99.8Mpx at zoom 1.
      const payload = buildRenderPageRequest(
        pdfOptions({ layout: preserveLayout(14400, 13000) }),
        security
      );

      expect(payload.browser?.viewport?.width).toBe(7680);
      expect(payload.browser?.viewport?.deviceScaleFactor).toBe(1);
    });

    it('refuses a capture over the 100Mpx output pixel budget, before calling the service', () => {
      // 7680 x 13100 at zoom 1 is 100.6Mpx.
      expect(() =>
        buildRenderPageRequest(pdfOptions({ layout: preserveLayout(7680, 13100) }), security)
      ).toThrow(RenderTooLargeError);
    });

    it('steps the zoom down to 1 when the measured height is over 8000px', () => {
      const payload = buildRenderPageRequest(
        pdfOptions({ layout: preserveLayout(1200, 8001) }),
        security
      );

      expect(payload.browser?.viewport?.deviceScaleFactor).toBe(1);
    });

    it('steps the zoom down to 1 when the area at zoom 2 is over 24Mpx', () => {
      // 3440 x 1800 at zoom 2 is 24.77Mpx.
      const payload = buildRenderPageRequest(
        pngOptions({ layout: preserveLayout(3440, 1800) }),
        security
      );

      expect(payload.browser?.viewport?.width).toBe(3440);
      expect(payload.browser?.viewport?.deviceScaleFactor).toBe(1);
    });

    it('keeps zoom 2 at exactly the 24Mpx area budget', () => {
      // 3000 x 2000 at zoom 2 is exactly 24Mpx.
      const payload = buildRenderPageRequest(
        pngOptions({ layout: preserveLayout(3000, 2000) }),
        security
      );

      expect(payload.browser?.viewport?.deviceScaleFactor).toBe(2);
    });

    it('rounds fractional measured dimensions to integers', () => {
      const payload = buildRenderPageRequest(
        pdfOptions({ layout: preserveLayout(1599.6, 900.4) }),
        security
      );

      expect(payload.browser?.viewport?.width).toBe(1600);
    });

    it('falls back to 1950px at zoom 1 when preserve_layout has no dimensions', () => {
      const payload = buildRenderPageRequest(
        pdfOptions({ layout: { id: 'preserve_layout' } }),
        security
      );

      expect(payload.browser?.viewport).toEqual({
        width: 1950,
        height: 1200,
        deviceScaleFactor: 1,
      });
    });

    it.each([
      ['NaN', { width: NaN, height: 900 }],
      ['zero', { width: 0, height: 900 }],
      ['negative', { width: 1600, height: -1 }],
    ])('falls back to 1950px at zoom 1 for %s dimensions', (_, dimensions) => {
      const payload = buildRenderPageRequest(
        pngOptions({ layout: { id: 'preserve_layout', dimensions } }),
        security
      );

      expect(payload.browser?.viewport).toEqual({
        width: 1950,
        height: 1200,
        deviceScaleFactor: 1,
      });
    });

    it('keeps the print layout at 1950px and zoom 1, ignoring dimensions', () => {
      const payload = buildRenderPageRequest(
        pdfOptions({ layout: { id: 'print', dimensions: { width: 1600, height: 900 } } }),
        security
      );

      expect(payload.browser?.viewport).toEqual({
        width: 1950,
        height: 1200,
        deviceScaleFactor: 1,
      });
      expect(payload.pdf?.mode).toBe('print');
    });

    it('falls back to 1950px at zoom 1 for a png with no layout', () => {
      const payload = buildRenderPageRequest(pngOptions(), security);

      expect(payload.browser?.viewport).toEqual({
        width: 1950,
        height: 1200,
        deviceScaleFactor: 1,
      });
    });
  });

  it('throws when called with more than one url', () => {
    expect(() =>
      buildRenderPageRequest(
        pdfOptions({
          urls: [
            [REDIRECT_URL, LOCATOR_CONTEXT],
            [REDIRECT_URL, LOCATOR_CONTEXT],
          ],
        }),
        security
      )
    ).toThrow(/exactly one URL per report, got 2/);
  });

  it('accepts a plain string url with no context', () => {
    const payload = buildRenderPageRequest(pdfOptions({ urls: [REDIRECT_URL] }), security);

    expect(payload.url).toBe(REDIRECT_URL);
    expect(payload.onNewDocumentScripts![1]).toContain('{"layout":"print"}');
  });

  it('passes the browser timezone through', () => {
    const payload = buildRenderPageRequest(
      pdfOptions({ browserTimezone: 'America/New_York' }),
      security
    );

    expect(payload.browser?.timezone).toBe('America/New_York');
  });

  it('flattens custom headers into requestHeaders, dropping undefined values', () => {
    const payload = buildRenderPageRequest(
      pdfOptions({
        headers: { 'x-single': 'a', 'x-multi': ['b', 'c'], 'x-missing': undefined },
      }),
      security
    );

    expect(payload.requestHeaders).toEqual({ 'x-single': 'a', 'x-multi': 'b, c' });
  });

  it('throws when called with no urls', () => {
    expect(() => buildRenderPageRequest(pdfOptions({ urls: [] }), security)).toThrow(
      /exactly one URL per report, got 0/
    );
  });

  describe('pageAuth.headers', () => {
    it('forwards a plain (non-UIAM) Authorization header without minting attestation', () => {
      const request = httpServerMock.createFakeKibanaRequest({
        headers: { authorization: 'ApiKey some-base64-key' },
      });

      const payload = buildRenderPageRequest(pdfOptions({ request }), security);

      expect(payload.pageAuth?.headers?.authorization).toBe('ApiKey some-base64-key');
      expect(
        security.authc.apiKeys.uiam?.getInternalCallerAttestationHeaders
      ).not.toHaveBeenCalled();
    });

    it('mints an attestation header for a UIAM (essu_) credential', () => {
      const request = httpServerMock.createFakeKibanaRequest({
        headers: { authorization: 'ApiKey essu_some-uiam-key' },
      });
      (
        security.authc.apiKeys.uiam!.getInternalCallerAttestationHeaders as jest.Mock
      ).mockReturnValue({ 'x-kbn-uiam-internal-caller-attestation': 'deadbeef' });

      const payload = buildRenderPageRequest(pdfOptions({ request }), security);

      expect(payload.pageAuth?.headers?.authorization).toBe('ApiKey essu_some-uiam-key');
      expect(payload.pageAuth?.headers?.['x-kbn-uiam-internal-caller-attestation']).toBe(
        'deadbeef'
      );
      expect(security.authc.apiKeys.uiam!.getInternalCallerAttestationHeaders).toHaveBeenCalledWith(
        expect.objectContaining({ scheme: 'ApiKey', credentials: 'essu_some-uiam-key' })
      );
    });

    it('forwards but does not attest a UIAM credential that is an external API key', () => {
      const request = httpServerMock.createFakeKibanaRequest({
        headers: { authorization: 'ApiKey essu_external-key' },
      });
      (security.authc.apiKeys.uiam!.isExternalApiKey as jest.Mock).mockReturnValue(true);

      const payload = buildRenderPageRequest(pdfOptions({ request }), security);

      expect(payload.pageAuth?.headers?.authorization).toBe('ApiKey essu_external-key');
      expect(
        security.authc.apiKeys.uiam!.getInternalCallerAttestationHeaders
      ).not.toHaveBeenCalled();
    });

    it('forwards a cookie header when present, alongside the credential', () => {
      const request = httpServerMock.createFakeKibanaRequest({
        headers: { authorization: 'ApiKey some-base64-key', cookie: 'sid=abc' },
      });

      const payload = buildRenderPageRequest(pdfOptions({ request }), security);

      expect(payload.pageAuth?.headers?.cookie).toBe('sid=abc');
    });

    it('produces empty pageAuth.headers when there is no request at all', () => {
      const payload = buildRenderPageRequest(pdfOptions({ request: undefined }), security);

      expect(payload.pageAuth?.headers).toEqual({});
    });
  });
});
