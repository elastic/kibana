/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DeclarativeRequest } from './to_request';

/**
 * Adds the headers the connector sends with every request. A header the request sets itself wins,
 * whatever its case, as it does over the client's defaults in Kibana.
 */
export const withStaticHeaders = (
  request: DeclarativeRequest,
  staticHeaders: Readonly<Record<string, string>>
): DeclarativeRequest => {
  const own = new Set(Object.keys(request.headers ?? {}).map((name) => name.toLowerCase()));
  const added = Object.entries(staticHeaders).filter(([name]) => !own.has(name.toLowerCase()));
  return added.length === 0
    ? request
    : { ...request, headers: { ...request.headers, ...Object.fromEntries(added) } };
};
