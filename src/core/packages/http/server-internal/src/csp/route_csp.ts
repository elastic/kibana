/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { RouteCsp, RouteCspDirective } from '@kbn/core-http-server';
import { defaultSrcChildDirectives } from './csp_directives';

interface RouteCspHeaders {
  csp: string;
  xFrameOptions?: 'DENY' | 'SAMEORIGIN';
}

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

const getGlobalSources = (
  directives: Map<string, string[]>,
  name: RouteCspDirective
): string[] | undefined => {
  const fallbackChains: Partial<Record<RouteCspDirective, RouteCspDirective[]>> = {
    'script-src-elem': ['script-src'],
    'script-src-attr': ['script-src'],
    'style-src-elem': ['style-src'],
    'style-src-attr': ['style-src'],
    'frame-src': ['child-src'],
    'worker-src': ['child-src', 'script-src'],
  };
  if (directives.has(name)) {
    return directives.get(name);
  }
  for (const fallback of fallbackChains[name] ?? []) {
    if (directives.has(fallback)) {
      return directives.get(fallback);
    }
  }
  return defaultSrcChildDirectives.includes(name) ? directives.get('default-src') : undefined;
};

/** Builds an enforced route policy while retaining the global policy's restrictions. */
export const getRouteCspHeaders = (
  globalHeader: string,
  routeCsp: RouteCsp,
  disableEmbedding: boolean
): RouteCspHeaders => {
  const directives = new Map<string, string[]>();
  for (const directive of globalHeader.split(';')) {
    const [name, ...values] = directive.trim().split(/\s+/);
    if (name) {
      directives.set(name, values);
    }
  }

  const routePolicy = Object.entries(routeCsp).map(([name, values]) => {
    if (
      name !== 'frame-ancestors' &&
      name !== 'form-action' &&
      !defaultSrcChildDirectives.includes(name as RouteCspDirective)
    ) {
      throw new Error(`Unsupported route CSP directive [${name}]`);
    }
    if (!values?.length) {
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
    if (name !== 'frame-ancestors') {
      const globalSources = getGlobalSources(directives, name as RouteCspDirective);
      if (
        globalSources &&
        values.some((value) => value !== "'none'" && !globalSources.includes(value))
      ) {
        throw new Error(`Route CSP directive [${name}] cannot add sources to the global policy`);
      }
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
  const csp = routePolicy.length
    ? [globalPolicy, routePolicy.join('; ')].filter(Boolean).join(', ')
    : globalPolicy;
  const frameAncestors = routeCsp['frame-ancestors'];
  const xFrameOptions: RouteCspHeaders['xFrameOptions'] = frameAncestors?.includes("'none'")
    ? 'DENY'
    : disableEmbedding || (frameAncestors?.length === 1 && frameAncestors[0] === "'self'")
      ? 'SAMEORIGIN'
      : undefined;

  return { csp, xFrameOptions };
};
