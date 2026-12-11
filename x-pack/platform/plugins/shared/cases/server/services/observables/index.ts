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
  MAX_OBSERVABLES_PER_WRITE_CHUNK,
  MAX_STORED_OBSERVABLES_PER_CASE,
} from '../../../common/constants';
import type { Observable } from '../../../common/types/domain';
import { CASE_REF_NAME } from '../../common/constants';
import type { ObservablePersistedAttributes } from '../../common/types/observable';
import type { User } from '../../common/types/user';
import {
  bulkCreateFailure,
  createWithRetry,
  ObservableBulkCreateError,
} from './operations/bulk_create';
import { ObservableGetter } from './operations/get';
import type { ObservableServiceContext, ObservableToCreate } from './types';
import { logged, ObservableBulkDeleteError, toObservable } from './utils';

export type {
  CaseHoldingKeys,
  CasesHoldingKeys,
  CaseWithFieldObservables,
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
export { ObservableBulkCreateError } from './operations/bulk_create';
export { caseFieldKeysQuery, observableKey } from './utils';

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
   * Creates observables under the ids the caller assigned, 1,000 a write, writing failed ones again
   * under the same ids. A 409 means an earlier attempt already created that id, so the observable
   * counts as created, and the write waits until a search returns it, because the counts that follow
   * search. On failure, ObservableBulkCreateError carries the observables it created.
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
        const created: Observable[] = [];

        for (const batch of chunk(observables, MAX_OBSERVABLES_PER_WRITE_CHUNK)) {
          const documents = batch.map(({ id, typeKey, value, description, createdAt }) => ({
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
          }));
          const { failures, conflicts } = await createWithRetry(
            this.context.unsecuredSavedObjectsClient,
            documents
          );
          await this.waitUntilSearchable(caseId, conflicts);

          created.push(...documents.filter(({ id }) => !failures.has(id)).map(toObservable));
          if (failures.size > 0) {
            throw new ObservableBulkCreateError(created, bulkCreateFailure(failures));
          }
        }

        return created;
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

  /**
   * Waits for saved objects that would otherwise be missing from the case's count. It warns rather
   * than throws when they stay unsearchable, because the objects are saved either way.
   */
  private async waitUntilSearchable(caseId: string, ids: string[]): Promise<void> {
    if (ids.length === 0) {
      return;
    }

    const searchable = await this.getter.waitUntilSearchable(ids).catch(() => false);
    if (!searchable) {
      this.context.log.warn(
        `${ids.length} observables an earlier attempt saved on case ${caseId} are not searchable yet, so the case's observable count can miss them`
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
    // Concurrent adds can take a case a little past its limit, so allow twice the limit, plus one
    // page for the find that comes back empty after full pages.
    const maxPages =
      Math.ceil((caseIds.length * 2 * MAX_STORED_OBSERVABLES_PER_CASE) / DELETE_PAGE_SIZE) + 1;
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
      `Deleted ${deleted} observables in ${maxPages} pages, more than the cases should ever hold, and more are left`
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
