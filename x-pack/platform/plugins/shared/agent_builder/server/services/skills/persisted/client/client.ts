/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/logging';
import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import { BulkOperationError } from '@kbn/storage-adapter';
import {
  createBadRequestError,
  createSkillNotFoundError,
  type PersistedSkillCreateRequest,
  type PersistedSkillUpdateRequest,
} from '@kbn/agent-builder-common';
import {
  createPersistedDocument,
  documentVersion,
  findPersistedDocument,
  persistedDocumentId,
  retryOnConflict,
} from '../../../../utils/persisted_documents';
import { createSpaceDslFilter } from '../../../../utils/spaces';
import type { SkillStorage } from './storage';
import { createStorage, skillIndexName } from './storage';
import { fromEs, createAttributes, updateDocument } from './converters';
import type { SkillDocument, SkillPersistedDefinition, SkillListOptions } from './types';

const MAX_SKILLS_PER_SPACE = 1000;
const skillAlreadyExists = (id: string) =>
  createBadRequestError(`Skill with id '${id}' already exists.`);

/**
 * Client for persisted skill definitions.
 */
export interface SkillClient {
  get(skillId: string): Promise<SkillPersistedDefinition>;
  list(options?: SkillListOptions): Promise<SkillPersistedDefinition[]>;
  create(request: PersistedSkillCreateRequest): Promise<SkillPersistedDefinition>;
  update(skillId: string, updates: PersistedSkillUpdateRequest): Promise<SkillPersistedDefinition>;
  /**
   * Deletes a skill. Throws if the skill does not exist or is plugin-managed.
   */
  delete(skillId: string): Promise<void>;
  /**
   * Creates multiple skills in a single bulk request.
   */
  bulkCreate(requests: PersistedSkillCreateRequest[]): Promise<SkillPersistedDefinition[]>;
  /**
   * Deletes all skills associated with the given plugin.
   */
  deleteByPluginId(pluginId: string): Promise<void>;
  /**
   * Fetches multiple skills by ID in a single ES query.
   * Silently omits skills that are not found.
   */
  bulkGet(ids: string[]): Promise<SkillPersistedDefinition[]>;
  has(skillId: string): Promise<boolean>;
}

export const createClient = ({
  space,
  logger,
  esClient,
}: {
  space: string;
  logger: Logger;
  esClient: ElasticsearchClient;
}): SkillClient => {
  const storage = createStorage({ logger, esClient });
  return new SkillClientImpl({ space, storage, logger, esClient });
};

class SkillClientImpl implements SkillClient {
  private readonly space: string;
  private readonly storage: SkillStorage;
  private readonly logger: Logger;
  private readonly esClient: ElasticsearchClient;

  constructor({
    space,
    storage,
    logger,
    esClient,
  }: {
    space: string;
    storage: SkillStorage;
    logger: Logger;
    esClient: ElasticsearchClient;
  }) {
    this.space = space;
    this.storage = storage;
    this.logger = logger;
    this.esClient = esClient;
  }

  async get(id: string): Promise<SkillPersistedDefinition> {
    const document = await this._get(id);
    if (!document) {
      throw createSkillNotFoundError({ skillId: id });
    }
    return fromEs(document);
  }

  async list(options?: SkillListOptions): Promise<SkillPersistedDefinition[]> {
    const response = await this.storage.getClient().search({
      query: {
        bool: {
          filter: [createSpaceDslFilter(this.space)],
        },
      },
      ...(options?.summaryOnly && {
        _source: { excludes: ['content', 'referenced_content'] },
        runtime_mappings: {
          referenced_content_count: {
            type: 'long' as const,
            script: {
              source:
                'emit(params._source.referenced_content == null ? 0 : params._source.referenced_content.size())',
            },
          },
        },
        fields: ['referenced_content_count'],
      }),
      size: MAX_SKILLS_PER_SPACE,
      track_total_hits: true,
    });

    const total =
      typeof response.hits.total === 'number'
        ? response.hits.total
        : (response.hits.total?.value ?? 0);

    if (total > MAX_SKILLS_PER_SPACE) {
      this.logger.warn(
        `Space "${this.space}" has ${total} skills which exceeds the limit of ${MAX_SKILLS_PER_SPACE}. Results are truncated.`
      );
    }

    return response.hits.hits.map((hit) => fromEs(hit as SkillDocument));
  }

  async create(createRequest: PersistedSkillCreateRequest): Promise<SkillPersistedDefinition> {
    const { id } = createRequest;

    // Defense-in-depth: the registry already checks uniqueness across all
    // providers, but we verify again at the storage layer to guard against
    // direct client usage or concurrent writes.
    if (await this._get(id)) {
      throw skillAlreadyExists(id);
    }

    const attributes = createAttributes({ createRequest, space: this.space });
    await createPersistedDocument(
      this.storage.getClient(),
      persistedDocumentId(this.space, id),
      attributes,
      () => skillAlreadyExists(id)
    );

    return this.get(id);
  }

  async bulkCreate(requests: PersistedSkillCreateRequest[]): Promise<SkillPersistedDefinition[]> {
    if (requests.length === 0) {
      return [];
    }

    const client = this.storage.getClient();
    // Legacy skills have random Elasticsearch IDs, so create-only writes cannot detect them.
    const existing = await client.search({
      query: {
        bool: {
          filter: [
            createSpaceDslFilter(this.space),
            { terms: { id: requests.map(({ id }) => id) } },
          ],
        },
      },
      size: 1,
      track_total_hits: false,
      _source: ['id'],
    });
    const existingId = existing.hits.hits[0]?._source?.id;
    if (existingId !== undefined) {
      throw skillAlreadyExists(existingId);
    }

    const creationDate = new Date();
    const allAttributes = requests.map((createRequest) =>
      createAttributes({ createRequest, space: this.space, creationDate })
    );

    try {
      await client.bulk({
        operations: allAttributes.map((attributes) => ({
          create: {
            _id: persistedDocumentId(this.space, attributes.id),
            document: attributes,
          },
        })),
        throwOnFail: true,
      });
    } catch (error) {
      if (!(error instanceof BulkOperationError)) {
        throw error;
      }
      await this.rollbackBulkCreate(error);
      const conflictIndex = error.response.items.findIndex(({ create }) => create?.status === 409);
      const conflict = requests[conflictIndex];
      if (conflict) {
        throw skillAlreadyExists(conflict.id);
      }
      throw error;
    }

    return allAttributes.map((attributes) => ({
      id: attributes.id,
      name: attributes.name,
      description: attributes.description,
      content: attributes.content,
      referenced_content: attributes.referenced_content,
      tool_ids: attributes.tool_ids,
      plugin_id: attributes.plugin_id,
      created_at: attributes.created_at,
      updated_at: attributes.updated_at,
      referenced_content_count: attributes.referenced_content?.length ?? 0,
    }));
  }

  private async rollbackBulkCreate(error: BulkOperationError): Promise<void> {
    // Only roll back versions confirmed to have been created by this failed batch.
    const operations = error.response.items.flatMap(({ create }) => {
      if (
        create?.result !== 'created' ||
        typeof create._id !== 'string' ||
        create._seq_no === undefined ||
        create._primary_term === undefined
      ) {
        return [];
      }
      return [
        {
          delete: {
            _id: create._id,
            if_seq_no: create._seq_no,
            if_primary_term: create._primary_term,
          },
        },
      ];
    });
    if (operations.length === 0) {
      return;
    }
    try {
      await this.storage.getClient().bulk({ operations, throwOnFail: true });
    } catch (rollbackError) {
      this.logger.warn(
        `Could not roll back a failed skill bulk create in space '${this.space}': ${rollbackError}`
      );
    }
  }

  async update(id: string, update: PersistedSkillUpdateRequest): Promise<SkillPersistedDefinition> {
    return retryOnConflict(`update skill '${id}'`, async () => {
      const document = await this._get(id);
      if (!document) {
        throw createSkillNotFoundError({ skillId: id });
      }

      const skill = fromEs(document);
      if (skill.plugin_id) {
        throw createBadRequestError(
          `Skill '${id}' is managed by plugin '${skill.plugin_id}' and cannot be modified directly.`
        );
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

  async delete(id: string): Promise<void> {
    return retryOnConflict(`delete skill '${id}'`, async () => {
      const document = await this._get(id);
      if (!document) {
        throw createSkillNotFoundError({ skillId: id });
      }

      const skill = fromEs(document);
      if (skill.plugin_id) {
        throw createBadRequestError(
          `Skill '${id}' is managed by plugin '${skill.plugin_id}' and cannot be deleted directly.`
        );
      }

      return async () => {
        const result = await this.storage.getClient().delete(documentVersion(document));
        if (result.result === 'not_found') {
          throw createSkillNotFoundError({ skillId: id });
        }
      };
    });
  }

  async deleteByPluginId(pluginId: string): Promise<void> {
    await this.esClient.deleteByQuery({
      index: `${skillIndexName}*`,
      query: {
        bool: {
          filter: [createSpaceDslFilter(this.space), { term: { plugin_id: pluginId } }],
        },
      },
    });
  }

  async bulkGet(ids: string[]): Promise<SkillPersistedDefinition[]> {
    if (ids.length === 0) {
      return [];
    }
    const response = await this.storage.getClient().search({
      query: {
        bool: {
          filter: [createSpaceDslFilter(this.space), { terms: { id: ids } }],
        },
      },
      size: ids.length,
      track_total_hits: false,
    });
    return response.hits.hits.map((hit) => fromEs(hit as SkillDocument));
  }

  async has(id: string): Promise<boolean> {
    const document = await this._get(id);
    return document !== undefined;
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
