/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { RouteCsp } from '@kbn/core-http-server';

interface RouteCspHeaders {
  csp: string;
  xFrameOptions?: 'DENY' | 'SAMEORIGIN';
}

interface CachedRouteCspHeaders {
  globalHeader: string;
  headers: RouteCspHeaders;
}

const routeCspHeadersCache = new WeakMap<RouteCsp, CachedRouteCspHeaders>();

const parseDirectives = (header: string): Map<string, string[]> => {
  const directives = new Map<string, string[]>();
  for (const directive of header.split(';')) {
    const [name, ...values] = directive.trim().split(/\s+/);
    if (name) {
      directives.set(name, values);
    }
  }
  return directives;
};

/**
 * Builds the CSP headers for a route whose policy was validated at registration.
 * The global policy is sent unchanged and the route policy is added as a second
 * enforced policy, so a route can only restrict what the global policy allows.
 */
export const getRouteCspHeaders = (globalHeader: string, routeCsp: RouteCsp): RouteCspHeaders => {
  const cached = routeCspHeadersCache.get(routeCsp);
  if (cached?.globalHeader === globalHeader) {
    return cached.headers;
  }

  const routePolicy = Object.entries(routeCsp).map(
    ([name, values]) => `${name} ${(values ?? []).join(' ')}`
  );
  // Copy the global reporting endpoints so violations of the route policy are reported too.
  const directives = parseDirectives(globalHeader);
  const reportingDirectives = ['report-to', 'report-uri']
    .filter((name) => directives.has(name))
    .map((name) => [name, ...(directives.get(name) ?? [])].join(' '));
  const csp = routePolicy.length
    ? [globalHeader, [...routePolicy, ...reportingDirectives].join('; ')].filter(Boolean).join(', ')
    : globalHeader;

  const frameAncestors = routeCsp['frame-ancestors'];
  let xFrameOptions: RouteCspHeaders['xFrameOptions'];
  if (frameAncestors?.includes("'none'")) {
    xFrameOptions = 'DENY';
  } else if (frameAncestors?.length === 1 && frameAncestors[0] === "'self'") {
    xFrameOptions = 'SAMEORIGIN';
  }

  const headers = { csp, xFrameOptions };
  routeCspHeadersCache.set(routeCsp, { globalHeader, headers });
  return headers;
};

/**
 * Returns the route's frame-ancestors sources that the global frame-ancestors
 * directive does not list. Both policies apply, so those sources cannot frame the route.
 */
export const getBlockedRouteFrameAncestors = (
  globalHeader: string,
  routeCsp: RouteCsp
): string[] => {
  const globalFrameAncestors = parseDirectives(globalHeader).get('frame-ancestors');
  const routeFrameAncestors = routeCsp['frame-ancestors'];
  if (!globalFrameAncestors || !routeFrameAncestors) {
    return [];
  }
  return routeFrameAncestors.filter(
    (source) => source !== "'none'" && !globalFrameAncestors.includes(source)
  );
};
