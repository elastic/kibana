/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { RouteCsp } from '@kbn/core-http-server';
import { validateRouteCsp } from './route_csp';

describe('validateRouteCsp', () => {
  it.each([
    { name: 'default-src', route: { 'default-src': ["'none'"] } },
    { name: 'several directives', route: { 'form-action': ["'self'"], 'img-src': ['https:'] } },
    { name: "frame-ancestors 'self'", route: { 'frame-ancestors': ["'self'"] } },
    {
      name: 'wildcard subdomain frame ancestors',
      route: { 'frame-ancestors': ['https://*.example.com', 'http://localhost:5601'] },
    },
  ])('accepts $name', ({ route }) => {
    expect(() => validateRouteCsp(route as RouteCsp)).not.toThrow();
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
      name: 'a policy separator',
      route: { 'img-src': ['https://images.example.com,script-src'] },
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
      error: "requires 'none', 'self', or an HTTP(S) origin with a host",
    },
    {
      name: 'a frame ancestor that matches every host',
      route: { 'frame-ancestors': ['https://*'] },
      error: "requires 'none', 'self', or an HTTP(S) origin with a host",
    },
  ])('rejects $name', ({ route, error }) => {
    expect(() => validateRouteCsp(route as RouteCsp)).toThrow(error);
  });
});
