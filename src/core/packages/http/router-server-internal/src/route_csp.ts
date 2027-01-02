/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { RouteCsp, RouteCspDirective } from '@kbn/core-http-server';

// A record (rather than an array) makes TypeScript require every RouteCspDirective here.
const supportedDirectiveMap: Readonly<Record<RouteCspDirective, true>> = {
  'child-src': true,
  'connect-src': true,
  'default-src': true,
  'font-src': true,
  'form-action': true,
  'frame-ancestors': true,
  'frame-src': true,
  'img-src': true,
  'manifest-src': true,
  'media-src': true,
  'object-src': true,
  'prefetch-src': true,
  'script-src': true,
  'script-src-attr': true,
  'script-src-elem': true,
  'style-src': true,
  'style-src-attr': true,
  'style-src-elem': true,
  'worker-src': true,
};

const isSupportedDirective = (name: string): name is RouteCspDirective =>
  Object.hasOwn(supportedDirectiveMap, name);

const isFrameAncestorSource = (source: string): boolean => {
  if (source === "'none'" || source === "'self'") {
    return true;
  }
  try {
    const url = new URL(source);
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      url.origin === source &&
      url.hostname !== '*'
    );
  } catch {
    return false;
  }
};

/** Throws if a route's CSP option is not a valid set of restricting source directives. */
export const validateRouteCsp = (routeCsp: RouteCsp): void => {
  for (const [name, values] of Object.entries(routeCsp)) {
    if (!isSupportedDirective(name)) {
      throw new Error(`Unsupported route CSP directive [${name}]`);
    }
    if (!Array.isArray(values) || values.length === 0) {
      throw new Error(`Route CSP directive [${name}] must have at least one source`);
    }
    if (values.some((value) => typeof value !== 'string' || !/^[^\s;,]+$/.test(value))) {
      throw new Error(`Route CSP directive [${name}] contains an invalid source`);
    }
    if (values.includes("'none'") && values.length > 1) {
      throw new Error(`Route CSP directive [${name}] cannot combine 'none' with other sources`);
    }
    if (name === 'frame-ancestors' && values.some((value) => !isFrameAncestorSource(value))) {
      throw new Error(
        `Route CSP directive [${name}] requires 'none', 'self', or an HTTP(S) origin with a host`
      );
    }
  }
};
