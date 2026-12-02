/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { isResponseError } from '@kbn/es-errors';
import type {
  AiIndexAutomation,
  AiIndexDest,
  AiIndexFeedbackAnalysis,
  AiIndexSource,
  AiIndexTrace,
} from '../../common/http_api/ai_indices';
import type { AiIndexDreamingConfig } from '../../common/dreaming';

const AI_INDEX_REGISTRY_PATH = '/_context_engine/ai_index';

/** The part of a registry record that Kibana sends; Elasticsearch sets the dates. */
export interface AiIndexRecordProperties {
  description?: string;
  managed: boolean;
  memory_enabled?: boolean;
  dest: AiIndexDest;
  automations: AiIndexAutomation[];
  sources: AiIndexSource[];
  traces: AiIndexTrace[];
  feedback_analysis?: AiIndexFeedbackAnalysis;
  dreaming?: AiIndexDreamingConfig;
}

/** A registry record as the Elasticsearch AI index registry APIs return it. */
export interface AiIndexRecord extends AiIndexRecordProperties {
  id: string;
  space: string;
  date_created: string;
  date_modified: string;
}

export interface AiIndexRegistryClient {
  get(aiIndexId: string, spaceId: string): Promise<AiIndexRecord | undefined>;
  /** With `create`, fails with a 409 when the record already exists. */
  put(
    aiIndexId: string,
    spaceId: string,
    properties: AiIndexRecordProperties,
    options?: { create?: boolean }
  ): Promise<'created' | 'updated'>;
  list(spaceId: string): Promise<AiIndexRecord[]>;
  /** Resolves `false` when there was no record to delete. */
  delete(aiIndexId: string, spaceId: string): Promise<boolean>;
}

const recordPath = (aiIndexId: string) =>
  `${AI_INDEX_REGISTRY_PATH}/${encodeURIComponent(aiIndexId)}`;

const isNotFound = (error: unknown) => isResponseError(error) && error.statusCode === 404;

/** Calls the Elasticsearch AI index registry APIs, which own the registry records. */
export const createAiIndexRegistryClient = (
  esClient: ElasticsearchClient
): AiIndexRegistryClient => ({
  async get(aiIndexId, spaceId) {
    try {
      return await esClient.transport.request<AiIndexRecord>({
        method: 'GET',
        path: recordPath(aiIndexId),
        querystring: { space: spaceId },
      });
    } catch (error) {
      if (isNotFound(error)) {
        return undefined;
      }
      throw error;
    }
  },

  async put(aiIndexId, spaceId, properties, { create = false } = {}) {
    const { result } = await esClient.transport.request<{ result: 'created' | 'updated' }>({
      method: 'PUT',
      path: recordPath(aiIndexId),
      querystring: { space: spaceId, ...(create && { create: true }) },
      body: properties,
    });
    return result;
  },

  async list(spaceId) {
    const { results } = await esClient.transport.request<{
      count: number;
      results: AiIndexRecord[];
    }>({ method: 'GET', path: AI_INDEX_REGISTRY_PATH, querystring: { space: spaceId } });
    return results;
  },

  async delete(aiIndexId, spaceId) {
    try {
      await esClient.transport.request({
        method: 'DELETE',
        path: recordPath(aiIndexId),
        querystring: { space: spaceId },
      });
      return true;
    } catch (error) {
      if (isNotFound(error)) {
        return false;
      }
      throw error;
    }
  },
});

/** The properties to send back when a record is rewritten with a change. */
export const toRecordProperties = ({
  id: _id,
  space: _space,
  date_created: _dateCreated,
  date_modified: _dateModified,
  ...properties
}: AiIndexRecord): AiIndexRecordProperties => properties;
