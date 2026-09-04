/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// proxy-from-env ships no type declarations.
declare module 'proxy-from-env' {
  export function getProxyForUrl(url: string | URL): string;
}
