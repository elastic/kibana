/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ACTION_SAVED_OBJECT_TYPE } from '@kbn/actions-plugin/server';
import type { SavedObjectReference, SavedObjectsClientContract } from '@kbn/core/server';
import { SavedObjectsUtils } from '@kbn/core/server';
import { nodeBuilder, nodeTypes } from '@kbn/es-query';
import { inject, injectable } from 'inversify';
import type { ExternalSourceSavedObjectAttributes } from '../../../saved_objects';
import { EXTERNAL_SOURCE_SAVED_OBJECT_TYPE } from '../../../saved_objects';
import { ExternalSourceSavedObjectsClientToken } from './tokens';
import type {
  ExternalSourceSavedObjectSortField,
  FindExternalSourceSavedObjectsParams,
  FindExternalSourceSavedObjectsResult,
  ExternalSourceSavedObjectDoc,
  ExternalSourceSavedObjectServiceContract,
  ExternalSourceSavedObjectWriteResult,
} from './types';

export type {
  ExternalSourceSavedObjectSortField,
  FindExternalSourceSavedObjectsParams,
  FindExternalSourceSavedObjectsResult,
  ExternalSourceSavedObjectDoc,
  ExternalSourceSavedObjectServiceContract,
  ExternalSourceSavedObjectWriteResult,
};

const SEARCH_FIELDS = ['metadata.name', 'metadata.description'];
const DEFAULT_SORT_FIELD: ExternalSourceSavedObjectSortField = 'metadata.name.keyword';
/**
 * Breaks ties in the requested sort. `_id` cannot be sorted on without a point in time,
 * so the saved object's root `created_at` is the closest stable key.
 */
const SORT_TIE_BREAKER_FIELD: ExternalSourceSavedObjectSortField = 'created_at';

/**
 * Reads and writes external source saved objects in the request's active space.
 * Saved object errors propagate to the caller.
 */
@injectable()
export class ExternalSourceSavedObjectService implements ExternalSourceSavedObjectServiceContract {
  constructor(
    @inject(ExternalSourceSavedObjectsClientToken)
    private readonly client: SavedObjectsClientContract
  ) {}

  public async create({
    attrs,
    references,
    id,
  }: {
    attrs: ExternalSourceSavedObjectAttributes;
    references: SavedObjectReference[];
    id?: string;
  }): Promise<ExternalSourceSavedObjectWriteResult> {
    const result = await this.client.create<ExternalSourceSavedObjectAttributes>(
      EXTERNAL_SOURCE_SAVED_OBJECT_TYPE,
      attrs,
      { id: id ?? SavedObjectsUtils.generateId(), overwrite: false, references }
    );
    return { id: result.id, version: result.version };
  }

  public async get(id: string): Promise<ExternalSourceSavedObjectDoc> {
    const doc = await this.client.get<ExternalSourceSavedObjectAttributes>(
      EXTERNAL_SOURCE_SAVED_OBJECT_TYPE,
      id
    );
    return {
      id: doc.id,
      attributes: doc.attributes,
      version: doc.version,
      references: doc.references ?? [],
    };
  }

  public async update({
    id,
    attrs,
    references,
    version,
  }: {
    id: string;
    attrs: ExternalSourceSavedObjectAttributes;
    references: SavedObjectReference[];
    version: string;
  }): Promise<ExternalSourceSavedObjectWriteResult> {
    const result = await this.client.update<ExternalSourceSavedObjectAttributes>(
      EXTERNAL_SOURCE_SAVED_OBJECT_TYPE,
      id,
      attrs,
      { version, mergeAttributes: false, references }
    );
    return { id: result.id, version: result.version };
  }

  public async delete({ id }: { id: string }): Promise<void> {
    await this.client.delete(EXTERNAL_SOURCE_SAVED_OBJECT_TYPE, id);
  }

  public async find({
    page,
    perPage,
    search,
    sortField = DEFAULT_SORT_FIELD,
    sortOrder = 'asc',
    connectorId,
    types,
  }: FindExternalSourceSavedObjectsParams): Promise<FindExternalSourceSavedObjectsResult> {
    const result = await this.client.find<ExternalSourceSavedObjectAttributes>({
      type: EXTERNAL_SOURCE_SAVED_OBJECT_TYPE,
      page,
      perPage,
      // Saved objects rejects a sort that names the same field twice.
      sort:
        sortField === SORT_TIE_BREAKER_FIELD
          ? [{ field: sortField, order: sortOrder }]
          : [
              { field: sortField, order: sortOrder },
              { field: SORT_TIE_BREAKER_FIELD, order: 'asc' },
            ],
      ...(search
        ? { search, searchFields: SEARCH_FIELDS, defaultSearchOperator: 'AND' as const }
        : {}),
      ...(connectorId ? { hasReference: { type: ACTION_SAVED_OBJECT_TYPE, id: connectorId } } : {}),
      ...(types?.length
        ? {
            filter: nodeBuilder.or(
              types.map((type) =>
                nodeBuilder.is(
                  `${EXTERNAL_SOURCE_SAVED_OBJECT_TYPE}.attributes.type`,
                  nodeTypes.literal.buildNode(type, true)
                )
              )
            ),
          }
        : {}),
    });

    return {
      saved_objects: result.saved_objects.map((doc) => ({
        id: doc.id,
        attributes: doc.attributes,
        version: doc.version,
        references: doc.references ?? [],
      })),
      total: result.total,
    };
  }
}
