/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { RouteCsp } from '@kbn/core-http-server';
import { defaultSrcChildDirectives } from './csp_directives';

interface RouteCspHeaders {
  csp: string;
  xFrameOptions?: 'DENY' | 'SAMEORIGIN';
}

interface CachedRouteCspHeaders {
  globalHeader: string;
  disableEmbedding: boolean;
  headers: RouteCspHeaders;
}

const routeCspHeadersCache = new WeakMap<RouteCsp, CachedRouteCspHeaders>();
const supportedDirectives = new Set<string>([
  ...defaultSrcChildDirectives,
  'default-src',
  'form-action',
  'frame-ancestors',
]);

const isFrameAncestorSource = (source: string): boolean => {
  if (source === "'none'" || source === "'self'") {
    return true;
  }
  try {
    const url = new URL(source);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin === source;
  } catch {
    return false;
  }
};

/** Builds an enforced route policy while retaining the global policy's restrictions. */
export const getRouteCspHeaders = (
  globalHeader: string,
  routeCsp: RouteCsp,
  disableEmbedding: boolean
): RouteCspHeaders => {
  const cached = routeCspHeadersCache.get(routeCsp);
  if (cached?.globalHeader === globalHeader && cached.disableEmbedding === disableEmbedding) {
    return cached.headers;
  }

  const directives = new Map<string, string[]>();
  for (const directive of globalHeader.split(';')) {
    const [name, ...values] = directive.trim().split(/\s+/);
    if (name) {
      directives.set(name, values);
    }
  }

  const routePolicy = Object.entries(routeCsp).map(([name, values]) => {
    if (!supportedDirectives.has(name)) {
      throw new Error(`Unsupported route CSP directive [${name}]`);
    }
    if (!Array.isArray(values) || values.length === 0) {
      throw new Error(`Route CSP directive [${name}] must have at least one source`);
    }
    if (values.some((value) => !/^[^\s;,]+$/.test(value))) {
      throw new Error(`Route CSP directive [${name}] contains an invalid source`);
    }
    if (values.includes("'none'") && values.length > 1) {
      throw new Error(`Route CSP directive [${name}] cannot combine 'none' with other sources`);
    }
    if (name === 'frame-ancestors' && values.some((value) => !isFrameAncestorSource(value))) {
      throw new Error(`Route CSP directive [${name}] requires 'none', 'self', or an HTTP origin`);
    }
    return `${name} ${values.join(' ')}`;
  });

  if (routeCsp['frame-ancestors'] && !disableEmbedding) {
    directives.delete('frame-ancestors');
  }

  const globalPolicy = [...directives]
    .map(([name, values]) => [name, ...values].join(' '))
    .join('; ');
  // Browsers enforce every comma-separated policy. Keeping the global policy
  // separate preserves its source restrictions (frame-ancestors is the exception).
  const reportingDirectives = ['report-to', 'report-uri']
    .filter((name) => directives.has(name))
    .map((name) => [name, ...(directives.get(name) ?? [])].join(' '));
  const csp = routePolicy.length
    ? [globalPolicy, [...routePolicy, ...reportingDirectives].join('; ')].filter(Boolean).join(', ')
    : globalPolicy;
  const frameAncestors = routeCsp['frame-ancestors'];
  let xFrameOptions: RouteCspHeaders['xFrameOptions'];
  if (frameAncestors?.includes("'none'")) {
    xFrameOptions = 'DENY';
  } else if (disableEmbedding || (frameAncestors?.length === 1 && frameAncestors[0] === "'self'")) {
    xFrameOptions = 'SAMEORIGIN';
  }

  const headers = { csp, xFrameOptions };
  routeCspHeadersCache.set(routeCsp, { globalHeader, disableEmbedding, headers });
  return headers;
};
