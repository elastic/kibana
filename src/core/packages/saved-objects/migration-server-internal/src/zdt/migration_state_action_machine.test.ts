/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import * as Either from 'fp-ts/Either';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { createMigrationRunStats } from '../metrics';
import type { State } from './state';
import { createInitialState } from './state';
import {
  createContextMock,
  createOutdatedDocumentSearchState,
  createPostDocInitState,
  createPostInitState,
} from './test_helpers';
import { migrationStateActionMachine } from './migration_state_action_machine';

describe('migrationStateActionMachine', () => {
  const context = createContextMock({ typeVirtualVersions: { foo: '10.3.0', bar: '10.2.0' } });
  const previousMappings = {
    properties: {},
    _meta: {
      mappingVersions: { foo: '10.1.0', bar: '10.2.0' },
      docVersions: { foo: '10.1.0', bar: '10.2.0' },
    },
  };

  const next = jest.fn((state: State) =>
    state.controlState === 'DONE' || state.controlState === 'FATAL'
      ? null
      : () => Promise.resolve(Either.right('action_succeeded'))
  );

  // a model that transitions through the provided states
  const transitionModel = (states: State[]) => {
    const remaining = [...states];
    return () => {
      const nextState = remaining.shift();
      if (!nextState) {
        throw new Error("states didn't contain a terminal state");
      }
      return nextState;
    };
  };

  const migrationStates: State[] = [
    { ...createPostInitState(), controlState: 'UPDATE_MAPPING_MODEL_VERSIONS', previousMappings },
    {
      ...createOutdatedDocumentSearchState(),
      controlState: 'OUTDATED_DOCUMENTS_SEARCH_BULK_INDEX',
      previousMappings,
      currentBatch: 0,
      bulkOperationBatches: [
        [
          [{ index: { _id: 'foo:1' } }, { type: 'foo' }],
          [{ index: { _id: 'foo:2' } }, { type: 'foo' }],
        ],
      ],
    },
    {
      ...createPostDocInitState(),
      controlState: 'UPDATE_DOCUMENT_MODEL_VERSIONS',
      previousMappings,
    },
  ];

  const run = (states: State[]) => {
    const stats = createMigrationRunStats();
    const promise = migrationStateActionMachine({
      initialState: createInitialState(context),
      context,
      next,
      model: transitionModel(states),
      logger: loggingSystemMock.createLogger(),
      stats,
    });
    return { stats, promise };
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('does not collect anything for a no-op migration', async () => {
    const { stats, promise } = run([{ ...createPostInitState(), controlState: 'DONE' }]);

    await expect(promise).resolves.toEqual(expect.objectContaining({ status: 'patched' }));
    expect(stats).toEqual(createMigrationRunStats());
  });

  it('collects the documents and model versions of a migration', async () => {
    const { stats, promise } = run([
      ...migrationStates,
      { ...createPostInitState(), controlState: 'DONE' },
    ]);

    await expect(promise).resolves.toEqual(expect.objectContaining({ status: 'patched' }));
    expect(stats).toEqual({
      indexCreated: false,
      mappingsUpdated: true,
      documentsMigrated: 2,
      modelVersionsPerType: { foo: 2 },
    });
  });

  it('collects what was done before a migration failed', async () => {
    const { stats, promise } = run([
      ...migrationStates.slice(0, 2),
      { ...createPostInitState(), controlState: 'FATAL', reason: 'something went wrong' },
    ]);

    await expect(promise).rejects.toThrow(/something went wrong/);
    expect(stats).toEqual({
      indexCreated: false,
      mappingsUpdated: true,
      documentsMigrated: 2,
      modelVersionsPerType: { foo: 2 },
    });
  });
});
