/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildBulkRequest, readBulkRejections } from './bulk_request';

describe('buildBulkRequest', () => {
  it('writes one create action per document as NDJSON, ending in a newline', () => {
    const { url, headers, body } = buildBulkRequest('http://ingest/_bulk', 'logs-orders-default', [
      { 'order.id': 'ord-1' },
      { 'order.id': 'ord-2' },
    ]);

    expect(url).toBe('http://ingest/_bulk');
    expect(headers).toEqual({ 'content-type': 'application/x-ndjson' });
    expect(body).toBe(
      [
        '{"create":{"_index":"logs-orders-default"}}',
        '{"order.id":"ord-1"}',
        '{"create":{"_index":"logs-orders-default"}}',
        '{"order.id":"ord-2"}',
        '',
      ].join('\n')
    );
  });
});

describe('readBulkRejections', () => {
  it('counts the items that were not queued, with the first reason', () => {
    const body = JSON.stringify({
      errors: true,
      items: [
        { create: { status: 201 } },
        { create: { status: 403, error: { type: 'security_exception', reason: 'not allowed' } } },
        { create: { status: 403, error: { type: 'security_exception', reason: 'again' } } },
      ],
    });

    expect(readBulkRejections(body)).toEqual({ count: 2, reason: 'not allowed' });
  });

  it('reads an answer it cannot parse as nothing refused', () => {
    expect(readBulkRejections('')).toEqual({ count: 0 });
  });
});
