/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';

export interface SourceRecordResponse {
  readonly found: boolean;
  readonly index: string;
  readonly id: string;
  readonly source?: Record<string, unknown>;
}

/**
 * An index a finding may name: a data stream or its backing index for a vendor or Elastic Defend
 * stream of this space. The route reads as the current user, and this keeps it from reading anything
 * else by index name.
 */
export const isSpaceSourceIndex = (index: string, spaceId: string): boolean =>
  (/^(\.ds-)?logs-[a-z0-9_.*-]+$/.test(index) &&
    (index.includes(`-${spaceId}-`) || index.endsWith(`-${spaceId}`))) ||
  // A mock source's own index for the space, which is where its records are kept.
  new RegExp(`^poc-v3-sources-[a-z0-9_]+-${spaceId.replace(/[^a-z0-9_-]/gi, '')}$`).test(index);

/** The record a rule event names, fetched by the concrete index and document ID the rule's query returned. */
export const readSourceRecord = async ({
  esClient,
  spaceId,
  index,
  id,
}: {
  esClient: ElasticsearchClient;
  spaceId: string;
  index: string;
  id: string;
}): Promise<SourceRecordResponse> => {
  if (!isSpaceSourceIndex(index, spaceId)) return { found: false, index, id };
  try {
    const response = await esClient.get({ index, id });
    return {
      found: response.found,
      index,
      id,
      source: response._source as Record<string, unknown> | undefined,
    };
  } catch (error) {
    if ((error as { statusCode?: number }).statusCode === 404) return { found: false, index, id };
    throw error;
  }
};
