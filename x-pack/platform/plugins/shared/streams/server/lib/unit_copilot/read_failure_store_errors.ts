/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { FAILURE_STORE_SELECTOR } from '../../../common/constants';

/** An error type the failure store of a data stream holds, and one message of it. */
export interface FailureStoreError {
  type: string;
  documents: number;
  /** The newest message of this type. It names one document, so it stands for the others. */
  example?: string;
}

/**
 * Whether a destination writes to this cluster, so that the failure store of a data stream it
 * names is the one read here. Another type writes elsewhere, where a data stream of the same name
 * is another one.
 */
export const writesToThisCluster = ({ type }: { type: string }): boolean =>
  type === 'elasticsearch';

interface ErrorsAggregations {
  types: {
    buckets: Array<{
      key: string;
      doc_count: number;
      newest: { hits: { hits: Array<{ _source?: { error?: { message?: string } } }> } };
    }>;
  };
}

const MAX_ERROR_TYPES = 3;
const MAX_MESSAGE_LENGTH = 300;
// A collection is named by the records, so only a plain data stream name is searched: no
// wildcard, list or selector of its own.
const DATA_STREAM_NAME = /^[a-z0-9][a-z0-9._-]*$/;

const shorten = (message: string): string =>
  message.length > MAX_MESSAGE_LENGTH ? `${message.slice(0, MAX_MESSAGE_LENGTH)}…` : message;

/**
 * Why the failure stores of data streams took documents in the window: per data stream its most
 * frequent error types, each with one message. It reads as the user, so a data stream whose
 * failure store they may not read, or that cannot be read, is left out.
 */
export const readFailureStoreErrors = async ({
  esClient,
  dataStreams,
  window,
  logger,
}: {
  esClient: ElasticsearchClient;
  dataStreams: string[];
  window: { start: string; end: string };
  logger: Logger;
}): Promise<Record<string, FailureStoreError[]>> => {
  const entries = await Promise.all(
    dataStreams
      .filter((name) => DATA_STREAM_NAME.test(name))
      .map(async (name): Promise<Array<[string, FailureStoreError[]]>> => {
        try {
          const { aggregations } = await esClient.search<unknown, ErrorsAggregations>({
            index: `${name}${FAILURE_STORE_SELECTOR}`,
            size: 0,
            track_total_hits: false,
            query: { range: { '@timestamp': { gte: window.start, lt: window.end } } },
            aggs: {
              types: {
                terms: { field: 'error.type', size: MAX_ERROR_TYPES },
                aggs: {
                  newest: {
                    top_hits: {
                      size: 1,
                      sort: [{ '@timestamp': 'desc' }],
                      _source: ['error.message'],
                    },
                  },
                },
              },
            },
          });
          const errors = (aggregations?.types.buckets ?? []).map(
            ({ key, doc_count: documents, newest }): FailureStoreError => {
              const message = newest.hits.hits[0]?._source?.error?.message;
              return { type: key, documents, ...(message ? { example: shorten(message) } : {}) };
            }
          );
          return errors.length > 0 ? [[name, errors]] : [];
        } catch (error) {
          logger.debug(`Could not read the failure store of [${name}]: ${error}`);
          return [];
        }
      })
  );
  return Object.fromEntries(entries.flat());
};
