/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'node:crypto';
import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import { isNotFoundError } from '@kbn/es-errors';
import type { Logger } from '@kbn/logging';
import Boom from '@hapi/boom';
import type {
  StorageClientGetRequest,
  StorageClientGetResponse,
  StorageClientIndex,
  StorageClientIndexRequest,
  StorageClientSearch,
} from '@kbn/storage-adapter';
import { isVersionConflictError } from './is_version_conflict_error';
import { createSpaceDslFilter, isDefaultSpace } from './spaces';

interface PersistedSource {
  _id?: string;
  space?: string;
  id?: string;
  name?: string;
}

interface Reader<Source extends PersistedSource> {
  get(request: StorageClientGetRequest): Promise<StorageClientGetResponse<Source>>;
  search: StorageClientSearch<Source>;
}

export type PersistedDocument<Source extends PersistedSource> = Pick<
  StorageClientGetResponse<Source>,
  '_id' | '_seq_no' | '_primary_term'
> & { _source: Source };

const MAX_WRITE_ATTEMPTS = 3;
const MAX_DOCUMENT_ID_BYTES = 512;
const MAX_DUPLICATE_HITS = 100;

export const persistedDocumentId = (space: string, key: string): string => {
  // Use an alternate format when an underscore could be part of a space ID. The colon prefix
  // keeps these IDs distinct from the existing system agent format.
  const ambiguous = space.includes('_') || /^[a-z0-9-]*_/.test(key);
  const id = ambiguous ? `:${space}:${key}` : `${space}_${key}`;
  // Elasticsearch limits document _ids to 512 bytes.
  return Buffer.byteLength(id) <= MAX_DOCUMENT_ID_BYTES
    ? id
    : `::${createHash('sha256').update(id).digest('hex')}`;
};

const getDocument = async <Source extends PersistedSource>(
  client: Reader<Source>,
  id: string
): Promise<PersistedDocument<Source> | undefined> => {
  try {
    const { _id, _source, _seq_no, _primary_term } = await client.get({ id });
    return _source && { _id, _source, _seq_no, _primary_term };
  } catch (error) {
    if (isNotFoundError(error)) {
      return undefined;
    }
    throw error;
  }
};

export const findPersistedDocument = async <Source extends PersistedSource>({
  client,
  logger,
  space,
  key,
  field = 'id',
  legacyQuery,
  documentMatches,
}: {
  client: Reader<Source>;
  logger: Logger;
  space: string;
  key: string;
  field?: 'id' | 'name';
  legacyQuery?: QueryDslQueryContainer;
  documentMatches?: (document: PersistedDocument<Source>) => boolean;
}): Promise<PersistedDocument<Source> | undefined> => {
  const matches = (
    document: PersistedDocument<Source> | undefined
  ): document is PersistedDocument<Source> =>
    !!document &&
    (document._source.space === space ||
      (document._source.space === undefined && isDefaultSpace(space))) &&
    (document._source[field] === key || !!documentMatches?.(document));

  const document = await getDocument(client, persistedDocumentId(space, key));
  const preferred = matches(document) ? document : undefined;

  // The search is for compatibility and duplicate diagnostics. Use a realtime GET for
  // the current contents and version of every document selected for use.
  const response = await client.search({
    track_total_hits: false,
    size: MAX_DUPLICATE_HITS,
    _source: ['id'],
    query: {
      bool: {
        filter: [createSpaceDslFilter(space), legacyQuery ?? { term: { [field]: key } }],
      },
    },
  });
  const ids = new Set(preferred ? [preferred._id] : []);
  for (const { _id } of response.hits.hits) {
    if (_id !== undefined) {
      ids.add(_id);
    }
  }

  if (ids.size > 1) {
    logger.warn(
      `Duplicate documents for ${field} '${key}' in space '${space}' (Elasticsearch _ids: ${JSON.stringify([...ids])}).`
    );
  }

  if (preferred) {
    return preferred;
  }

  for (const id of ids) {
    const candidate = await getDocument(client, id);
    if (matches(candidate)) {
      return candidate;
    }
  }
  return undefined;
};

export const createPersistedDocument = async <Source>(
  client: { index: StorageClientIndex<Source> },
  id: string,
  document: StorageClientIndexRequest<Source>['document'],
  alreadyExists: () => Error | Promise<Error>
): Promise<void> => {
  try {
    await client.index({ id, document, op_type: 'create' });
  } catch (error) {
    if (isVersionConflictError(error)) {
      throw await alreadyExists();
    }
    throw error;
  }
};

export const documentVersion = ({
  _id,
  _seq_no,
  _primary_term,
}: PersistedDocument<PersistedSource>): {
  id: string;
  if_seq_no: number;
  if_primary_term: number;
} => ({ id: _id, if_seq_no: _seq_no, if_primary_term: _primary_term });

export const retryOnConflict = async <Result>(
  operation: string,
  prepare: () => Promise<() => Promise<Result>>
): Promise<Result> => {
  for (let attempt = 1; attempt <= MAX_WRITE_ATTEMPTS; attempt++) {
    const write = await prepare();
    try {
      return await write();
    } catch (error) {
      if (!isVersionConflictError(error)) {
        throw error;
      }
    }
  }

  throw Boom.conflict(
    `Could not ${operation} after ${MAX_WRITE_ATTEMPTS} attempts because the document kept changing.`
  );
};
