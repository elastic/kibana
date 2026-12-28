/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** The lower-case host of a URL; undefined when it is not a URL with a real host (a placeholder). */
export const hostOfUrl = (value: string): string | undefined => {
  try {
    const { hostname } = new URL(value);
    return /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i.test(hostname) ? hostname.toLowerCase() : undefined;
  } catch {
    return undefined;
  }
};
