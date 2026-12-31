/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * A variable of a URL or path template, such as `{id}`, capturing its name. Not global, so it
 * holds no state; `new RegExp(TEMPLATE_VARIABLE, 'g')` matches every variable.
 */
export const TEMPLATE_VARIABLE = /\{([^{}]+)\}/;

const URL_ORIGIN = /^[a-z][a-z\d+.-]*:\/\/[^/?#]*/i;

/**
 * Splits an absolute URL, or template, into its origin and the rest. A relative one has no
 * origin. Matches the origin as a prefix only, so a long input cannot make the match backtrack.
 */
export const splitUrlOrigin = (url: string): { origin?: string; path: string } => {
  const [origin] = URL_ORIGIN.exec(url) ?? [];
  return origin === undefined ? { path: url } : { origin, path: url.slice(origin.length) };
};
