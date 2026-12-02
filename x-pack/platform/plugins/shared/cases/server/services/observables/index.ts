/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { chunk, partition } from 'lodash';
import type { SavedObject } from '@kbn/core/server';
import { isSavedObjectErrorResult } from '@kbn/core/server';
import {
  CASE_OBSERVABLE_SAVED_OBJECT,
  CASE_SAVED_OBJECT,
  MAX_STORED_OBSERVABLES_PER_CASE,
} from '../../../common/constants';
import type { Observable } from '../../../common/types/domain';
import { CASE_REF_NAME } from '../../common/constants';
import type { ObservablePersistedAttributes } from '../../common/types/observable';
import type { User } from '../../common/types/user';
import { ObservableGetter } from './operations/get';
import type { ObservableServiceContext, ObservableToCreate } from './types';
import { logged, ObservableBulkDeleteError, throwOnErrors } from './utils';

export type {
  CaseHoldingKeys,
  CasesHoldingKeys,
  CaseWithFieldObservables,
  CountCasesByKeysArgs,
  FindCasesByKeysArgs,
  FindObservablesPageArgs,
  GetObservablesPreviewsOptions,
  ObservableKey,
  ObservableSortField,
  ObservableSortValues,
  ObservablesPageItem,
  ObservablesPreview,
  ObservableToCreate,
  ObservableMatches,
} from './types';
export type { CaseFieldKeyCountAggregations } from './utils';
export {
  buildCaseFieldKeyCountAggregations,
  caseFieldKeysQuery,
  observableKey,
  readCaseFieldKeyCounts,
} from './utils';

/** Objects one bulk create request to Elasticsearch writes. */
const BULK_CREATE_CHUNK_SIZE = 1_000;

/** Objects one page of a case delete removes. */
const DELETE_PAGE_SIZE = 1_000;

/**
 * Writes `cases-observables` objects, one per observable of a case; `getter` reads them. The
 * service does not authorize: callers authorize the case first.
 */
export class ObservableService {
  private readonly _getter: ObservableGetter;

  constructor(private readonly context: ObservableServiceContext) {
    this._getter = new ObservableGetter(context);
  }

  public get getter() {
    return this._getter;
  }

  /**
   * Creates observables under the ids the caller assigned. A 409 means an earlier attempt of the
   * same request already created that id, so the observable counts as created.
   */
  public async bulkCreate({
    caseId,
    owner,
    observables,
    user,
  }: {
    caseId: string;
    owner: string;
    observables: ObservableToCreate[];
    user: User;
  }): Promise<Observable[]> {
    return logged(
      this.context.log,
      `bulk create ${observables.length} observables on case ${caseId}`,
      async () => {
        const references = [{ type: CASE_SAVED_OBJECT, name: CASE_REF_NAME, id: caseId }];
        const chunks = chunk(observables, BULK_CREATE_CHUNK_SIZE);

        for (const [chunkIndex, observablesChunk] of chunks.entries()) {
          const { saved_objects: results } =
            await this.context.unsecuredSavedObjectsClient.bulkCreate<ObservablePersistedAttributes>(
              observablesChunk.map(({ id, typeKey, value, description, createdAt }) => ({
                type: CASE_OBSERVABLE_SAVED_OBJECT,
                id,
                attributes: {
                  owner,
                  type_key: typeKey,
                  value,
                  description,
                  source_attachment_ids: [],
                  created_at: createdAt,
                  created_by: user,
                  updated_at: null,
                  updated_by: null,
                },
                references,
              })),
              // Saved object indices have one shard, so the last chunk's refresh exposes every chunk.
              { refresh: chunkIndex === chunks.length - 1 ? 'wait_for' : false }
            );

          throwOnErrors('create', results, 409);
        }

        return observables.map(({ id, typeKey, value, description, createdAt }) => ({
          id,
          typeKey,
          value,
          description,
          createdAt,
          updatedAt: null,
        }));
      }
    );
  }

  /**
   * Updates an observable `getter.getForCase` returned, which checked it belongs to the case. Its
   * version makes a concurrent edit fail with a 409.
   */
  public async update({
    observable: { id, version },
    attributes,
  }: {
    observable: SavedObject<ObservablePersistedAttributes>;
    attributes: Partial<
      Pick<ObservablePersistedAttributes, 'value' | 'description' | 'updated_at' | 'updated_by'>
    >;
  }): Promise<void> {
    await logged(this.context.log, `update observable ${id}`, () =>
      this.context.unsecuredSavedObjectsClient.update<ObservablePersistedAttributes>(
        CASE_OBSERVABLE_SAVED_OBJECT,
        id,
        attributes,
        { version, refresh: 'wait_for' }
      )
    );
  }

  /**
   * Deletes observables `getter.getForCase` returned, which checked they belong to the case, and
   * returns how many it deleted. Ones that are already gone are not an error and are not counted.
   */
  public async bulkDelete(
    observables: Array<SavedObject<ObservablePersistedAttributes>>
  ): Promise<number> {
    return this.deleteByIds(observables.map(({ id }) => id));
  }

  /**
   * Deletes every object of cases that were just deleted, a page at a time, skipping any case that
   * still exists. It never rejects, because the cases are already gone; a failure is logged and
   * their objects stay in the index.
   */
  public async deleteForDeletedCases(deletedCaseIds: string[]): Promise<void> {
    const { log } = this.context;
    const casesLabel = `[${deletedCaseIds.join(', ')}]`;

    try {
      const confirmedCaseIds = await this.confirmDeleted(deletedCaseIds);
      const deleted = await this.deleteForCases(confirmedCaseIds);
      log.debug(`Deleted ${deleted} observables of deleted cases ${casesLabel}`);
    } catch (error) {
      log.error(
        `Failed to delete the observables of deleted cases ${casesLabel}, so they stay in the index: ${error}`,
        { error }
      );
    }
  }

  /** The cases that are gone; a case that still exists, or could not be read, keeps its objects. */
  private async confirmDeleted(caseIds: string[]): Promise<string[]> {
    if (caseIds.length === 0) {
      return [];
    }

    const { log } = this.context;
    const { saved_objects: cases } = await logged(
      log,
      `check that ${caseIds.length} cases are deleted`,
      () =>
        this.context.unsecuredSavedObjectsClient.bulkGet(
          caseIds.map((id) => ({ type: CASE_SAVED_OBJECT, id, fields: ['owner'] }))
        )
    );

    const [gone, kept] = partition(
      cases,
      (result) => isSavedObjectErrorResult(result) && result.error.statusCode === 404
    );

    if (kept.length > 0) {
      const keptLabel = kept.map(({ id }) => id).join(', ');
      log.warn(
        `Did not delete the observables of cases [${keptLabel}], which still exist or could not be read`
      );
    }

    return gone.map(({ id }) => id);
  }

  private async deleteForCases(caseIds: string[]): Promise<number> {
    // One more page than the cases can fill, for the find that comes back empty after full pages.
    const maxPages =
      Math.ceil((caseIds.length * MAX_STORED_OBSERVABLES_PER_CASE) / DELETE_PAGE_SIZE) + 1;
    let deleted = 0;

    for (let page = 1; page <= maxPages; page++) {
      const ids = await this.getter.findIdsForCases(caseIds, DELETE_PAGE_SIZE);
      const pageDeleted = await this.deleteByIds(ids);
      deleted += pageDeleted;

      // A full page that deleted nothing would come back from the next find unchanged.
      if (ids.length < DELETE_PAGE_SIZE || pageDeleted === 0) {
        return deleted;
      }
    }

    throw new Error(
      `Deleted ${deleted} observables in ${maxPages} pages, the most the cases can hold, and more are left`
    );
  }

  private async deleteByIds(ids: string[]): Promise<number> {
    if (ids.length === 0) {
      return 0;
    }

    return logged(this.context.log, `delete ${ids.length} observables`, async () => {
      const { statuses } = await this.context.unsecuredSavedObjectsClient.bulkDelete(
        ids.map((id) => ({ type: CASE_OBSERVABLE_SAVED_OBJECT, id })),
        { refresh: 'wait_for' }
      );

      const deletedIds = statuses.filter(({ success }) => success).map(({ id }) => id);
      const failures = statuses.filter(
        ({ success, error }) => !success && error?.statusCode !== 404
      );
      if (failures.length > 0) {
        throw new ObservableBulkDeleteError(deletedIds, failures);
      }

      return deletedIds.length;
    });
  }
}
