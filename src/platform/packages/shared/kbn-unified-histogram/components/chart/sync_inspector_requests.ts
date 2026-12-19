/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Request, RequestResponder } from '@kbn/inspector-plugin/public';
import type { RequestAdapter } from '@kbn/inspector-plugin/public';

/**
 * Copies the current requests into a long-lived adapter without sharing its mutable storage.
 * Completed request objects are reused: resetting the source replaces its map rather than changing them.
 */
export const syncInspectorRequests = (
  source: RequestAdapter | undefined,
  target: RequestAdapter
): void => {
  const requests = new Map<string, Request>();
  const responses = new WeakMap<Request, RequestResponder>();
  for (const [request, responder] of source?.getRequestEntries() ?? []) {
    requests.set(request.id, request);
    responses.set(request, responder);
  }
  target.loadFromEntries(requests, responses);
  target.emit('change');
};
