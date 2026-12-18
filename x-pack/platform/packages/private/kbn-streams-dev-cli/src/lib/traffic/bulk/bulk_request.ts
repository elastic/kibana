/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IngestRequest } from '../http_sender';
import type { BusinessDocument } from './business_events';

interface BulkResponseBody {
  errors?: boolean;
  items?: Array<{ create?: { status?: number; error?: { type?: string; reason?: string } } }>;
}

/**
 * The request an Elasticsearch client's bulk helper sends: one `create` action per document.
 * The managed bulk endpoint accepts no other action, and only indices that start with
 * `logs-`, `metrics-` or `traces-`; the unit decides where the document really goes.
 */
export const buildBulkRequest = (
  url: string,
  index: string,
  documents: readonly BusinessDocument[]
): IngestRequest => ({
  url,
  body: documents
    .flatMap((document) => [
      JSON.stringify({ create: { _index: index } }),
      JSON.stringify(document),
    ])
    .concat('')
    .join('\n'),
  headers: { 'content-type': 'application/x-ndjson' },
});

/**
 * Documents a bulk request was answered 200 for but that were refused one by one: the
 * response carries a status per item, and 201 means queued.
 */
export const readBulkRejections = (responseBody: string): { count: number; reason?: string } => {
  try {
    const { items = [] } = JSON.parse(responseBody) as BulkResponseBody;
    const refused = items.filter(({ create }) => (create?.status ?? 201) >= 300);
    return { count: refused.length, reason: refused[0]?.create?.error?.reason };
  } catch {
    return { count: 0 };
  }
};
