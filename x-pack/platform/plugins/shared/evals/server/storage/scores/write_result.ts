/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { AnyIDataStreamClient } from '@kbn/data-streams';

export interface IngestFailure {
  index: number;
  status: number;
  reason: string;
}

export interface WriteResult {
  ingested: number;
  conflicted: number;
  failed: IngestFailure[];
}

export const EMPTY_WRITE_RESULT: Readonly<WriteResult> = Object.freeze({
  ingested: 0,
  conflicted: 0,
  failed: [],
});

type CreateResponse = Awaited<ReturnType<AnyIDataStreamClient['create']>>;

/**
 * Counts the documents a data stream `create` call wrote. A 409 means the document was
 * already written by an earlier attempt, so it counts as conflicted rather than failed.
 */
export const summarizeCreateResponse = ({
  response,
  documentCount,
  logger,
  label,
}: {
  response: CreateResponse;
  documentCount: number;
  logger: Logger;
  label: string;
}): WriteResult => {
  let conflicted = 0;
  const failed: IngestFailure[] = [];

  response.items.forEach((item, index) => {
    const createItem = item.create;
    const status = createItem?.status;
    if (!status) {
      failed.push({ index, status: 500, reason: 'unknown failure reason' });
      return;
    }

    if (status === 409) {
      conflicted += 1;
      return;
    }

    if (status < 200 || status >= 300) {
      failed.push({
        index,
        status,
        reason: createItem.error?.reason ?? createItem.error?.type ?? 'unknown failure reason',
      });
    }
  });

  if (failed.length > 0) {
    logger.warn(
      `${label} ingestion had ${failed.length} failure(s): ${failed
        .map((f) => f.reason)
        .join('; ')}`
    );
  }

  return {
    ingested: documentCount - conflicted - failed.length,
    conflicted,
    failed,
  };
};
