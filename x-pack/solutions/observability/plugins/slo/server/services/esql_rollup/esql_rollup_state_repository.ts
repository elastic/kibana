/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsClientContract } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import {
  ESQL_ROLLUP_STATE_LAST_ERROR_MAX_LENGTH,
  SO_SLO_ESQL_ROLLUP_STATE_TYPE,
  getEsqlRollupStateId,
} from '../../saved_objects/slo_esql_rollup_state';

export interface EsqlRollupState {
  sloId: string;
  revision: number;
  spaceId: string;
  checkpoint?: string;
  lastAttemptAt?: string;
  lastSuccessAt?: string;
  lastError?: string;
}

export interface EsqlRollupStateKey {
  sloId: string;
  revision: number;
}

export class EsqlRollupStateRepository {
  constructor(private soClient: SavedObjectsClientContract) {}

  /** Returns the found states keyed by `${sloId}-${revision}`; missing documents are omitted. */
  async bulkGet(keys: EsqlRollupStateKey[]): Promise<Map<string, EsqlRollupState>> {
    const states = new Map<string, EsqlRollupState>();
    if (keys.length === 0) {
      return states;
    }

    const { saved_objects: savedObjects } = await this.soClient.bulkGet<EsqlRollupState>(
      keys.map(({ sloId, revision }) => ({
        type: SO_SLO_ESQL_ROLLUP_STATE_TYPE,
        id: getEsqlRollupStateId(sloId, revision),
      }))
    );

    for (const savedObject of savedObjects) {
      if ('attributes' in savedObject) {
        states.set(savedObject.id, savedObject.attributes);
      }
    }

    return states;
  }

  async upsert(state: EsqlRollupState): Promise<void> {
    // an error longer than the schema limit would fail the write and hide the failure
    const lastError = state.lastError?.slice(0, ESQL_ROLLUP_STATE_LAST_ERROR_MAX_LENGTH);
    await this.soClient.create<EsqlRollupState>(
      SO_SLO_ESQL_ROLLUP_STATE_TYPE,
      { ...state, ...(lastError !== undefined && { lastError }) },
      {
        id: getEsqlRollupStateId(state.sloId, state.revision),
        overwrite: true,
      }
    );
  }

  async delete(sloId: string, revision: number): Promise<void> {
    try {
      await this.soClient.delete(
        SO_SLO_ESQL_ROLLUP_STATE_TYPE,
        getEsqlRollupStateId(sloId, revision)
      );
    } catch (err) {
      if (SavedObjectsErrorHelpers.isNotFoundError(err)) {
        return;
      }
      throw err;
    }
  }
}
