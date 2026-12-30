/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KiJsonValue } from '@kbn/context-engine-common';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { isNotFoundError, isResponseError } from '@kbn/es-errors';
import { isEsqlUnknownIndexError } from '@kbn/storage-adapter';
import { isIndexPattern } from '../../common/ai_index_dest';
import { MAX_AI_INDEX_QUERY_LIMIT, MAX_SEARCHABLE_AI_INDICES } from '../../common/constants';
import type { QueryAiIndicesResponse } from '../../common/http_api/ai_indices';
import { isKiJsonObject } from '../../common/ki_lifecycle_status';
import { AiIndexThrottledError } from './errors';
import { probeAiIndices, type ProbedAiIndex } from './filter_readable_ai_indices';
import { executeAiIndexQuery } from './query';
import type { AiIndexSearchTarget, AiIndexService } from './service';

export interface SearchAiIndicesRequest {
  readonly query: string;
  readonly userId: string;
  readonly size: number;
  /** When omitted, searches every readable AI index in the space. An empty list searches none. */
  readonly aiIndexIds?: readonly string[];
}

export interface SearchAiIndicesParams extends SearchAiIndicesRequest {
  readonly esClient: ElasticsearchClient;
  readonly aiIndexService: Pick<AiIndexService, 'listSearchTargets' | 'listByIds'>;
  readonly logger: Logger;
  readonly spaceId: string;
}

export interface AiIndexSearchResult {
  readonly id: string;
  readonly aiIndexId: string;
  readonly date?: string;
  readonly content: string;
  readonly attributes?: Record<string, KiJsonValue>;
}

type Row = Record<string, KiJsonValue | undefined>;

const BACKING_INDEX_PATTERN = /^\.ds-(.+)-\d{4}\.\d{2}\.\d{2}-\d+$/;
const MAX_MISSING_INDEX_RETRIES = 3;

const assertSearchScope = ({
  spaceId,
  userId,
  query,
  size,
}: Pick<SearchAiIndicesParams, 'spaceId' | 'userId' | 'query' | 'size'>): void => {
  if (spaceId.trim() === '') {
    throw new Error('AI index search requires a non-empty spaceId');
  }
  if (userId.trim() === '') {
    throw new Error('AI index search requires a non-empty userId');
  }
  if (query.trim() === '') {
    throw new Error('AI index search requires a non-empty query');
  }
  if (!Number.isInteger(size) || size > MAX_AI_INDEX_QUERY_LIMIT) {
    throw new Error(`AI index search size must be an integer at most ${MAX_AI_INDEX_QUERY_LIMIT}`);
  }
};

const probeReadable = async ({
  esClient,
  aiIndices,
  logger,
}: {
  esClient: ElasticsearchClient;
  aiIndices: AiIndexSearchTarget[];
  logger: Logger;
}): Promise<ProbedAiIndex[]> => {
  try {
    const probed = await probeAiIndices({ esClient, aiIndices, logger });
    const throttled = probed.find(({ failure }) => failure?.throttled);
    if (throttled?.failure) {
      throw new AiIndexThrottledError(throttled.failure.reason);
    }
    return probed;
  } catch (error) {
    if (isResponseError(error) && error.statusCode === 403) {
      logger.debug(`AI index search skipped: no readable AI index (${error.message})`);
      return [];
    }
    throw error;
  }
};

const buildHybridQuery = (targets: readonly AiIndexSearchTarget[], size: number): string => {
  const fromSources = targets.map(({ dest }) => JSON.stringify(dest.value)).join(', ');
  return [
    `FROM ${fromSources} METADATA _id, _index, _score`,
    '| FORK',
    `    ( WHERE MATCH(content, ?query) | SORT _score DESC | LIMIT ${size} )`,
    `    ( WHERE MATCH(content.semantic, ?query) | SORT _score DESC | LIMIT ${size} )`,
    '| FUSE',
    '| SORT _score DESC, _id ASC',
    '| KEEP _index, _id, id, updated_at, @timestamp, content, attributes',
  ].join('\n');
};

const toRows = ({ columns, values }: QueryAiIndicesResponse): Row[] =>
  values.map((value) =>
    Object.fromEntries(columns.map(({ name }, column) => [name, value[column]]))
  );

const nonEmptyString = (value: KiJsonValue | undefined): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;

/**
 * Returns the active, unexpired Knowledge Indicators of the selected readable AI indices that best match the query, in hybrid rank order.
 */
export const searchAiIndices = async (
  params: SearchAiIndicesParams
): Promise<AiIndexSearchResult[]> => {
  assertSearchScope(params);
  if (params.size <= 0 || params.aiIndexIds?.length === 0) {
    return [];
  }

  const { esClient, aiIndexService, logger, spaceId, userId, query, size, aiIndexIds } = params;
  const registry =
    aiIndexIds === undefined
      ? await aiIndexService.listSearchTargets(spaceId, { size: MAX_SEARCHABLE_AI_INDICES })
      : await aiIndexService.listByIds(aiIndexIds, spaceId);
  if (aiIndexIds === undefined && registry.length >= MAX_SEARCHABLE_AI_INDICES) {
    logger.warn(
      `Space '${spaceId}' reached the limit of ${MAX_SEARCHABLE_AI_INDICES} searchable AI indices. A search over all of them skips any beyond the limit.`
    );
  }
  const selected = registry.filter(({ dest }) => !isIndexPattern(dest.value));
  if (selected.length === 0) {
    return [];
  }
  const probed = await probeReadable({ esClient, aiIndices: selected, logger });

  const targetsByDest = new Map<string, AiIndexSearchTarget>();
  for (const { aiIndex, failure, missing } of probed) {
    if (failure === undefined && !missing && !targetsByDest.has(aiIndex.dest.value)) {
      targetsByDest.set(aiIndex.dest.value, aiIndex);
    }
  }
  let response: QueryAiIndicesResponse | undefined;
  let reprobed = false;
  for (let attempt = 0; targetsByDest.size > 0; attempt++) {
    const targets = [...targetsByDest.values()];
    try {
      response = await executeAiIndexQuery({
        esClient,
        spaceId,
        query: buildHybridQuery(targets, size),
        params: { query },
        limit: size,
        user_id: userId,
        aiIndexDests: targets.map(({ dest }) => dest),
        allowPartialResults: false,
      });
      break;
    } catch (error) {
      if (attempt >= MAX_MISSING_INDEX_RETRIES) {
        throw error;
      }
      if (isNotFoundError(error) && error.body?.error?.type === 'index_not_found_exception') {
        targetsByDest.delete(error.body.error.index);
      } else if (isEsqlUnknownIndexError(error)) {
        if (targets.length === 1) {
          return [];
        }
        if (reprobed) {
          throw error;
        }
        reprobed = true;
        const refreshed = await probeReadable({ esClient, aiIndices: targets, logger });
        for (const { aiIndex, missing } of refreshed) {
          if (missing) {
            targetsByDest.delete(aiIndex.dest.value);
          }
        }
      }
      if (targetsByDest.size === targets.length) {
        throw error;
      }
    }
  }
  if (!response) {
    return [];
  }

  const resolveAiIndexId = (index: string | undefined): string | undefined => {
    if (index === undefined) {
      return undefined;
    }
    const plain = targetsByDest.get(index);
    if (plain?.dest.type === 'index') {
      return plain.id;
    }
    const streamName = BACKING_INDEX_PATTERN.exec(index)?.[1];
    const stream = streamName !== undefined ? targetsByDest.get(streamName) : undefined;
    return stream?.dest.type === 'data_stream' ? stream.id : undefined;
  };

  return toRows(response).flatMap((row): AiIndexSearchResult[] => {
    const aiIndexId = resolveAiIndexId(nonEmptyString(row._index));
    const id = nonEmptyString(row.id) ?? nonEmptyString(row._id);
    const content = nonEmptyString(row.content);
    if (aiIndexId === undefined || id === undefined || content === undefined) {
      return [];
    }
    const date = nonEmptyString(row.updated_at) ?? nonEmptyString(row['@timestamp']);
    const { attributes } = row;
    return [
      {
        id,
        aiIndexId,
        ...(date ? { date } : {}),
        content,
        ...(isKiJsonObject(attributes) && Object.keys(attributes).length > 0 ? { attributes } : {}),
      },
    ];
  });
};
