/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import type { Logger } from '@kbn/logging';
import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import { createToolNotFoundError, createBadRequestError } from '@kbn/agent-builder-common';
import type { ToolCreateParams } from '@kbn/agent-builder-server';
import {
  createPersistedDocument,
  documentVersion,
  findPersistedDocument,
  persistedDocumentId,
  retryOnConflict,
} from '../../../../utils/persisted_documents';
import { createSpaceDslFilter } from '../../../../utils/spaces';
import type { ToolTypeUpdateParams, ToolProviderListFilters } from '../../tool_provider';
import type { ToolStorage } from './storage';
import { createStorage } from './storage';
import { fromEs, createAttributes, updateDocument } from './converters';
import type { ToolDocument, ToolPersistedDefinition } from './types';

/**
 * Client for persisted tool definitions.
 */
export interface ToolClient {
  get(toolId: string): Promise<ToolPersistedDefinition>;
  list(filters?: ToolProviderListFilters): Promise<ToolPersistedDefinition[]>;
  create(esqlTool: ToolCreateParams): Promise<ToolPersistedDefinition>;
  update(toolId: string, updates: ToolTypeUpdateParams): Promise<ToolPersistedDefinition>;
  delete(toolId: string): Promise<boolean>;
}

export const createClient = ({
  space,
  logger,
  esClient,
}: {
  space: string;
  logger: Logger;
  esClient: ElasticsearchClient;
}): ToolClient => {
  const storage = createStorage({ logger, esClient });
  return new ToolClientImpl({ space, storage, logger });
};

class ToolClientImpl {
  private readonly space: string;
  private readonly storage: ToolStorage;

  private readonly logger: Logger;

  constructor({ space, storage, logger }: { space: string; storage: ToolStorage; logger: Logger }) {
    this.space = space;
    this.storage = storage;
    this.logger = logger;
  }

  async get(id: string): Promise<ToolPersistedDefinition> {
    const document = await this._get(id);
    if (!document) {
      throw createToolNotFoundError({
        toolId: id,
      });
    }
    return fromEs(document);
  }

  async list(filters?: ToolProviderListFilters): Promise<ToolPersistedDefinition[]> {
    const filterClauses: QueryDslQueryContainer[] = [createSpaceDslFilter(this.space)];

    if (filters?.types && filters.types.length > 0) {
      filterClauses.push({ terms: { type: filters.types } });
    }
    if (filters?.tags && filters.tags.length > 0) {
      filterClauses.push({ terms: { tags: filters.tags } });
    }

    const document = await this.storage.getClient().search({
      query: {
        bool: {
          filter: filterClauses,
        },
      },
      size: 1000,
      track_total_hits: false,
    });

    return document.hits.hits.map((hit) => fromEs(hit as ToolDocument));
  }

  async create(createRequest: ToolCreateParams): Promise<ToolPersistedDefinition> {
    const { id } = createRequest;

    const alreadyExists = () => createBadRequestError(`Tool with id '${id}' already exists.`);
    if (await this._get(id)) {
      throw alreadyExists();
    }

    const attributes = createAttributes({ createRequest, space: this.space });
    await createPersistedDocument(
      this.storage.getClient(),
      persistedDocumentId(this.space, id),
      attributes,
      alreadyExists
    );

    return this.get(id);
  }

  async update(id: string, update: ToolTypeUpdateParams): Promise<ToolPersistedDefinition> {
    return retryOnConflict(`update tool '${id}'`, async () => {
      const document = await this._get(id);
      if (!document) {
        throw createToolNotFoundError({
          toolId: id,
        });
      }

      const updatedAttributes = updateDocument({
        current: document._source,
        update,
      });

      return async () => {
        await this.storage.getClient().index({
          ...documentVersion(document),
          document: updatedAttributes,
        });

        return fromEs({
          _id: document._id,
          _source: updatedAttributes,
        });
      };
    });
  }

  async delete(id: string): Promise<boolean> {
    return retryOnConflict(`delete tool '${id}'`, async () => {
      const document = await this._get(id);
      if (!document) {
        throw createToolNotFoundError({ toolId: id });
      }
      return async () => {
        const result = await this.storage.getClient().delete(documentVersion(document));
        if (result.result === 'not_found') {
          throw createToolNotFoundError({ toolId: id });
        }
        return true;
      };
    });
  }

  private _get(id: string) {
    return findPersistedDocument({
      client: this.storage.getClient(),
      logger: this.logger,
      space: this.space,
      key: id,
    });
  }
}
