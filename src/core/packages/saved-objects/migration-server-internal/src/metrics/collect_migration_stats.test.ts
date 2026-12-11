/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import * as Either from 'fp-ts/Either';
import * as Option from 'fp-ts/Option';
import type { State as V2State } from '../state';
import type { State as ZdtState } from '../zdt/state';
import {
  createContextMock,
  createOutdatedDocumentSearchState,
  createPostDocInitState,
  createPostInitState,
} from '../zdt/test_helpers';
import { collectV2MigrationStats, collectZdtMigrationStats } from './collect_migration_stats';
import { createMigrationRunStats } from './migration_run_stats';

const bulkOperationBatches = [
  [
    [{ index: { _id: '1' } }, { type: 'foo' }],
    [{ index: { _id: '2' } }, { type: 'foo' }],
  ],
  [[{ index: { _id: '3' } }, { type: 'foo' }], { delete: { _id: '4' } }],
];

describe('collectZdtMigrationStats', () => {
  const context = createContextMock({
    typeVirtualVersions: { foo: '10.3.0', bar: '10.2.0' },
  });
  const previousMappings = {
    properties: {},
    _meta: {
      mappingVersions: { foo: '10.1.0', bar: '10.1.0' },
      docVersions: { foo: '10.1.0', bar: '10.1.0' },
    },
  };

  const collect = (state: ZdtState, res: Either.Either<unknown, unknown>) => {
    const stats = createMigrationRunStats();
    collectZdtMigrationStats({ stats, state, res, context });
    return stats;
  };

  it('does not collect anything for failed (left) responses', () => {
    const stats = collect(
      { ...createPostInitState(), controlState: 'UPDATE_MAPPING_MODEL_VERSIONS', previousMappings },
      Either.left({ type: 'retryable_es_client_error' })
    );
    expect(stats).toEqual(createMigrationRunStats());
  });

  it('collects index creation', () => {
    const state = {
      ...createPostInitState(),
      controlState: 'CREATE_TARGET_INDEX',
      indexMappings: { properties: {} },
      creationAliases: [],
    } as ZdtState;

    expect(collect(state, Either.right('create_index_succeeded')).indexCreated).toBe(true);
    expect(collect(state, Either.right('index_already_exists')).indexCreated).toBe(false);
  });

  it('collects mapping updates and the model versions introduced', () => {
    const stats = collect(
      { ...createPostInitState(), controlState: 'UPDATE_MAPPING_MODEL_VERSIONS', previousMappings },
      Either.right('update_mappings_meta_succeeded')
    );
    expect(stats.mappingsUpdated).toBe(true);
    expect(stats.modelVersionsPerType).toEqual({ foo: 2, bar: 1 });
  });

  it('collects the model versions introduced by the document migration', () => {
    const stats = collect(
      {
        ...createPostDocInitState(),
        controlState: 'UPDATE_DOCUMENT_MODEL_VERSIONS',
        previousMappings,
      },
      Either.right('update_mappings_meta_succeeded')
    );
    expect(stats.mappingsUpdated).toBe(false);
    expect(stats.modelVersionsPerType).toEqual({ foo: 2, bar: 1 });
  });

  it('collects the documents written by each bulk index batch', () => {
    const stats = createMigrationRunStats();
    const state = {
      ...createOutdatedDocumentSearchState(),
      controlState: 'OUTDATED_DOCUMENTS_SEARCH_BULK_INDEX',
      bulkOperationBatches,
      currentBatch: 0,
    } as ZdtState;

    collectZdtMigrationStats({ stats, state, res: Either.right('bulk_index_succeeded'), context });
    collectZdtMigrationStats({
      stats,
      state: { ...state, currentBatch: 1 } as ZdtState,
      res: Either.right('bulk_index_succeeded'),
      context,
    });

    expect(stats.documentsMigrated).toBe(3);
  });
});

describe('collectV2MigrationStats', () => {
  const collect = (state: Partial<V2State>, res: Either.Either<unknown, unknown>) => {
    const stats = createMigrationRunStats();
    collectV2MigrationStats({ stats, state: state as V2State, res });
    return stats;
  };

  it('does not collect anything for failed (left) responses', () => {
    const stats = collect(
      { controlState: 'CREATE_NEW_TARGET' },
      Either.left({ type: 'index_not_green_timeout' })
    );
    expect(stats).toEqual(createMigrationRunStats());
  });

  it('collects index creation', () => {
    const state = { controlState: 'CREATE_NEW_TARGET' } as const;
    expect(collect(state, Either.right('create_index_succeeded')).indexCreated).toBe(true);
    expect(collect(state, Either.right('index_already_exists')).indexCreated).toBe(false);
  });

  it('collects mapping updates, without counting model versions', () => {
    const stats = collect(
      {
        controlState: 'UPDATE_TARGET_MAPPINGS_META',
        sourceIndexMappings: Option.some({
          properties: {},
          _meta: { mappingVersions: { foo: '10.1.0' } },
        }),
        targetIndexMappings: {
          properties: {},
          _meta: { mappingVersions: { foo: '10.3.0' } },
        },
      },
      Either.right('update_mappings_succeeded')
    );
    expect(stats.mappingsUpdated).toBe(true);
    expect(stats.modelVersionsPerType).toEqual({});
  });

  it('collects the documents written by each bulk index batch', () => {
    const stats = createMigrationRunStats();
    const state = {
      controlState: 'TRANSFORMED_DOCUMENTS_BULK_INDEX',
      bulkOperationBatches,
      currentBatch: 1,
    } as unknown as V2State;

    collectV2MigrationStats({ stats, state, res: Either.right('bulk_index_succeeded') });

    expect(stats.documentsMigrated).toBe(1);
  });
});
