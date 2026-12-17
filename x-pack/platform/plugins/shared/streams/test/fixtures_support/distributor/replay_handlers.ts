/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RequestHandler } from 'msw';
import { http, HttpResponse } from 'msw';
import { findExchange, type DistributorRecording } from './recording';

const BODYLESS_METHODS: readonly string[] = ['GET', 'HEAD'];

/**
 * Answers every request from a recording. A request with no recorded answer gets a 500 that names
 * the key, and never a made-up success, because a silent `valid: true` would hide a stale fixture
 * or a drifted contract.
 */
export const createDistributorReplayHandlers = (
  recording: DistributorRecording
): RequestHandler[] => [
  http.all('*', async ({ request }) => {
    const { method } = request;
    const { pathname } = new URL(request.url);
    const body = BODYLESS_METHODS.includes(method) ? undefined : await request.text();

    const { exchange, pathTemplate, requestKey } = findExchange(recording, {
      method,
      path: pathname,
      body,
    });

    if (!exchange) {
      return HttpResponse.json(
        {
          message: `No recorded distributor exchange for ${method} ${pathTemplate} with request key [${requestKey}]. Record it with: node scripts/streams_fixtures.js record <scenario>`,
        },
        { status: 500 }
      );
    }

    const { etag } = exchange.headers;
    if (etag && request.headers.get('if-none-match') === etag) {
      return new HttpResponse(null, { status: 304, headers: { etag } });
    }

    return new HttpResponse(exchange.body === '' ? null : exchange.body, {
      status: exchange.status,
      headers: exchange.headers,
    });
  }),
];
