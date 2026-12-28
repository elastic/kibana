/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { RouteCsp } from '@kbn/core-http-server';
import { getRouteCspHeaders } from './route_csp';

describe('getRouteCspHeaders', () => {
  it.each([
    {
      name: 'default-src',
      global: "default-src 'self'",
      route: { 'default-src': ["'none'"] },
      expected: "default-src 'self', default-src 'none'",
    },
    {
      name: 'a scheme source',
      global: "img-src 'self' https:",
      route: { 'img-src': ['https://images.example.com'] },
      expected: "img-src 'self' https:, img-src https://images.example.com",
    },
    {
      name: 'a wildcard source',
      global: 'img-src *',
      route: { 'img-src': ['https://images.example.com'] },
      expected: 'img-src *, img-src https://images.example.com',
    },
    {
      name: 'a fallback directive',
      global: "child-src 'self'",
      route: { 'frame-src': ['https://frames.example.com'] },
      expected: "child-src 'self', frame-src https://frames.example.com",
    },
  ])('enforces $name alongside the global policy', ({ global, route, expected }) => {
    expect(getRouteCspHeaders(global, route as RouteCsp, false).csp).toBe(expected);
  });

  it('copies reporting endpoints into the route policy', () => {
    const global = "script-src 'self'; report-to csp; report-uri https://reports.example.com/csp";

    expect(getRouteCspHeaders(global, { 'script-src': ["'none'"] }, false).csp).toBe(
      `${global}, script-src 'none'; report-to csp; report-uri https://reports.example.com/csp`
    );
  });

  it("sets SAMEORIGIN when the route allows only 'self' to frame it", () => {
    expect(
      getRouteCspHeaders(
        'frame-ancestors https://embed.example.com',
        { 'frame-ancestors': ["'self'"] },
        false
      )
    ).toEqual({ csp: "frame-ancestors 'self'", xFrameOptions: 'SAMEORIGIN' });
  });

  it('accepts wildcard HTTP frame ancestors', () => {
    expect(getRouteCspHeaders('', { 'frame-ancestors': ['https://*.example.com'] }, false)).toEqual(
      { csp: 'frame-ancestors https://*.example.com', xFrameOptions: undefined }
    );
  });

  it('keeps the global embedding restriction and uses DENY for a route that forbids framing', () => {
    expect(
      getRouteCspHeaders("frame-ancestors 'self'", { 'frame-ancestors': ["'none'"] }, true)
    ).toEqual({
      csp: "frame-ancestors 'self', frame-ancestors 'none'",
      xFrameOptions: 'DENY',
    });
  });

  it.each([
    { name: 'an empty source list', route: { 'default-src': [] }, error: 'at least one source' },
    {
      name: "'none' combined with another source",
      route: { 'default-src': ["'none'", "'self'"] },
      error: "cannot combine 'none'",
    },
    {
      name: 'a header separator',
      route: { 'img-src': ['https://images.example.com;script-src'] },
      error: 'invalid source',
    },
    {
      name: 'a newline',
      route: { 'img-src': ['https://images.example.com\nscript-src'] },
      error: 'invalid source',
    },
    {
      name: 'an unsupported directive',
      route: { 'report-uri': ['https://reports.example.com'] },
      error: 'Unsupported route CSP directive',
    },
    {
      name: 'an invalid frame ancestor',
      route: { 'frame-ancestors': ["'none"] },
      error: "requires 'none', 'self', or an HTTP origin",
    },
  ])('rejects $name', ({ route, error }) => {
    expect(() => getRouteCspHeaders('', route as RouteCsp, false)).toThrow(error);
  });

  it('reuses headers prepared for a route and recomputes them for a different global policy', () => {
    const route: RouteCsp = { 'default-src': ["'none'"] };
    const first = getRouteCspHeaders("default-src 'self'", route, false);

    expect(getRouteCspHeaders("default-src 'self'", route, false)).toBe(first);
    expect(getRouteCspHeaders('default-src https:', route, false)).not.toBe(first);
  });
});
