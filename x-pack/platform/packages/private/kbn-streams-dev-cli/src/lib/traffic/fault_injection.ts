/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { BusinessDocument } from './bulk/business_events';
import type { MappedLog } from './otlp/logs';
import type { OtlpKeyValue } from './otlp/values';
import type { Random } from './random';

/**
 * The attribute broken records carry: one with an empty key, which is what a structured-log
 * parser makes of a line with a stray `=`. OTLP and every collector on the way accept it;
 * Elasticsearch cannot index a field without a name, so it rejects the document and the
 * data stream redirects it to its failure store.
 *
 * A type conflict (text in a numeric field, say) would not do: the logs templates set
 * `ignore_malformed`, so such documents are indexed with the offending field ignored.
 */
export const UNINDEXABLE_ATTRIBUTE: OtlpKeyValue = { key: '', value: { stringValue: 'true' } };

/** Whether a record was made unindexable by `injectUnindexableRecords`. */
export const isUnindexable = ({ record }: MappedLog): boolean =>
  record.attributes.includes(UNINDEXABLE_ATTRIBUTE);

/**
 * Makes a share of records unindexable. They travel the whole pipeline like any other
 * record and are only refused by Elasticsearch at the end, which fills the failure store.
 */
export const injectUnindexableRecords = (
  logs: MappedLog[],
  rate: number,
  random: Random
): MappedLog[] =>
  rate <= 0
    ? logs
    : logs.map((log) =>
        random() >= rate
          ? log
          : {
              ...log,
              record: {
                ...log.record,
                attributes: [...log.record.attributes, UNINDEXABLE_ATTRIBUTE],
              },
            }
      );

/**
 * The timestamp broken documents carry: a local date, as a shipper with the wrong date format
 * sends. The bulk endpoint queues the document all the same, and Elasticsearch, which cannot
 * parse the date, redirects it to the failure store.
 */
export const UNPARSEABLE_TIMESTAMP = '15/12/2026 14:47';

/** Whether a document was made unindexable by `injectUnindexableDocuments`. */
export const isUnindexableDocument = (document: BusinessDocument): boolean =>
  document['@timestamp'] === UNPARSEABLE_TIMESTAMP;

/** Makes a share of bulk documents unindexable, like `injectUnindexableRecords` does for logs. */
export const injectUnindexableDocuments = (
  documents: BusinessDocument[],
  rate: number,
  random: Random
): BusinessDocument[] =>
  rate <= 0
    ? documents
    : documents.map((document) =>
        random() >= rate ? document : { ...document, '@timestamp': UNPARSEABLE_TIMESTAMP }
      );

/**
 * An API key that is well-formed but that Elasticsearch never issued: what a shipper left
 * running with a revoked key presents. The ingest collector answers it with 401.
 */
export const UNKNOWN_API_KEY = Buffer.from(
  'c3RyZWFtcy1kZXYtcmV2b2tlZA:streams-dev-revoked-key'
).toString('base64');
