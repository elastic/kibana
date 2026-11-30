/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { chunk } from 'lodash';
import type { SavedObject } from '@kbn/core/server';
import { CASE_OBSERVABLE_SAVED_OBJECT, CASE_SAVED_OBJECT } from '../../../common/constants';
import type { Observable } from '../../../common/types/domain';
import { CASE_REF_NAME } from '../../common/constants';
import type { ObservablePersistedAttributes } from '../../common/types/observable';
import type { User } from '../../common/types/user';
import { ObservableGetter } from './operations/get';
import type { ObservableServiceContext, ObservableToCreate } from './types';
import { logged, ObservableBulkDeleteError, throwOnErrors } from './utils';

export type {
  CaseWithFieldObservables,
  DeleteForCasesParams,
  FindObservablesPageArgs,
  GetObservablesPreviewsOptions,
  ObservableKey,
  ObservableSortField,
  ObservablesPageItem,
  ObservablesPreview,
  ObservableToCreate,
} from './types';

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
   * Deletes every object of the cases now, a page at a time, and returns how many it deleted.
   * An aborted `signal` stops it before the next page.
   */
  public async deleteForCases(
    caseIds: string[],
    { signal }: { signal?: AbortSignal } = {}
  ): Promise<number> {
    let deleted = 0;

    for (;;) {
      signal?.throwIfAborted();

      const ids = await this.getter.findIdsForCases(caseIds, DELETE_PAGE_SIZE);
      const pageDeleted = await this.deleteByIds(ids);
      deleted += pageDeleted;

      // A full page that deleted nothing would come back from the next find unchanged.
      if (ids.length < DELETE_PAGE_SIZE || pageDeleted === 0) {
        return deleted;
      }
    }
  }

  /**
   * Deletes the objects of cases that were just deleted: in a background task when Task Manager
   * runs, otherwise before it returns. It never rejects, because the cases are already gone; a
   * failure is logged and their objects stay in the index.
   */
  public async deleteForDeletedCases(caseIds: string[]): Promise<void> {
    const { log } = this.context;
    const casesLabel = `[${caseIds.join(', ')}]`;

    try {
      const count = await this.getter.countForCases(caseIds);

      if (count === 0) {
        log.debug(`No observables to delete for deleted cases ${casesLabel}`);
        return;
      }

      if (await this.scheduleDeleteForCases(caseIds, count)) {
        return;
      }

      const deleted = await this.deleteForCases(caseIds);
      log.debug(`Deleted ${deleted} observables of deleted cases ${casesLabel}`);
    } catch (error) {
      log.error(
        `Failed to delete the observables of deleted cases ${casesLabel}, so they stay in the index: ${error}`,
        { error }
      );
    }
  }

  /** Returns whether the background deletion was scheduled. */
  private async scheduleDeleteForCases(caseIds: string[], count: number): Promise<boolean> {
    const { log, namespace, scheduleDeleteForCases } = this.context;
    const casesLabel = `[${caseIds.join(', ')}]`;

    if (scheduleDeleteForCases == null) {
      log.debug(
        `Task Manager is not available, deleting ${count} observables of ${casesLabel} now`
      );
      return false;
    }

    try {
      await scheduleDeleteForCases({ caseIds, namespace });
      log.debug(`Scheduled the deletion of ${count} observables of deleted cases ${casesLabel}`);
      return true;
    } catch (error) {
      log.warn(
        `Failed to schedule the deletion of ${count} observables of deleted cases ${casesLabel}, deleting them now: ${error}`,
        { error }
      );
      return false;
    }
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
