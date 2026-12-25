/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import {
  CASE_SAVED_OBJECT,
  MAX_OBSERVABLES_PER_EVENT,
  MAX_OBSERVABLES_PER_WRITE_CHUNK,
  MAX_STORED_OBSERVABLES_PER_CASE,
  OBSERVABILITY_OWNER,
  OBSERVABLE_TYPE_HOSTNAME,
} from '../../../common/constants';
import type { ObservablePost } from '../../../common/types/api';
import type { Observable } from '../../../common/types/domain';
import { UserActionTypes } from '../../../common/types/domain';
import { mockCases } from '../../mocks';
import { ObservableBulkCreateError } from '../../services/observables';
import type { ObservableToCreate } from '../../services/observables';
import { createCasesClientMock, createCasesClientMockArgs } from '../mocks';
import { addObservable, applyObservablesToCase, bulkAddObservables } from './observables';

const theCase = mockCases[0];
const {
  id: caseId,
  attributes: { owner },
} = theCase;

const host = (value: string): ObservablePost => ({
  typeKey: OBSERVABLE_TYPE_HOSTNAME.key,
  value,
  description: null,
});
const hosts = (length: number) => Array.from({ length }, (_, i) => host(`host-${i}.example`));
const stored = (post: ObservablePost, id = `stored-${post.value}`): Observable => ({
  ...post,
  id,
  description: post.description ?? null,
  createdAt: '2025-01-01T00:00:00.000Z',
  updatedAt: null,
});
const asCreated = (observables: ObservableToCreate[]): Observable[] =>
  observables.map((observable) => ({ ...observable, updatedAt: null }));

const setup = ({ typeWrites = true }: { typeWrites?: boolean } = {}) => {
  const clientArgs = createCasesClientMockArgs();
  const { caseService, observableService, userActionService } = clientArgs.services;
  const { createUserAction } = userActionService.creator;
  const childLog = clientArgs.logger.get();
  clientArgs.logger.get.mockReturnValue(childLog);

  clientArgs.config.observablesTypeWrites = { enabled: typeWrites };
  caseService.getCase.mockResolvedValue(theCase);
  caseService.patchCase.mockImplementation(async ({ originalCase, updatedAttributes }) => ({
    ...originalCase,
    attributes: updatedAttributes,
  }));
  createUserAction.mockResolvedValue(undefined);
  observableService.getter.findExisting.mockResolvedValue([]);
  observableService.getter.countForCase.mockResolvedValue(0);
  observableService.bulkCreate.mockImplementation(async ({ observables }) =>
    asCreated(observables)
  );

  const apply = (input: ObservablePost[]) => applyObservablesToCase(caseId, input, clientArgs);
  const createdIds = () =>
    observableService.bulkCreate.mock.calls.flatMap(([{ observables }]) =>
      observables.map(({ id }) => id)
    );
  const announcedIds = () =>
    jest
      .mocked(clientArgs.casesEventBus.emitObservablesAdded)
      .mock.calls.flatMap(([, payload]) => payload.observableIds);
  const expectOneAddAction = (count: number) => {
    expect(createUserAction).toHaveBeenCalledTimes(1);
    expect(createUserAction).toHaveBeenCalledWith({
      userAction: {
        type: UserActionTypes.observables,
        caseId,
        owner,
        user: clientArgs.user,
        payload: { observables: { count, actionType: 'add' } },
      },
    });
  };

  return {
    clientArgs,
    caseService,
    observableService,
    createUserAction,
    childLog,
    apply,
    createdIds,
    announcedIds,
    expectOneAddAction,
  };
};

describe('adding observables to dedicated storage', () => {
  it('saves new observables as objects, leaves the case field as it is, and records one action', async () => {
    const { apply, clientArgs, caseService, observableService, expectOneAddAction } = setup();
    const input = hosts(2);
    observableService.getter.countForCase.mockResolvedValue(input.length);

    const result = await apply(input);

    expect(observableService.bulkCreate).toHaveBeenCalledTimes(1);
    expect(observableService.bulkCreate).toHaveBeenCalledWith({
      caseId,
      owner,
      user: clientArgs.user,
      observables: input.map((observable) =>
        expect.objectContaining({ ...observable, id: expect.any(String) })
      ),
    });
    const { updatedAttributes } = caseService.patchCase.mock.calls[0][0];
    expect(updatedAttributes).toEqual({
      updated_at: expect.any(String),
      updated_by: clientArgs.user,
      total_observables: input.length,
    });
    expectOneAddAction(input.length);
    expect(result).toMatchObject({
      status: 'added',
      newlyAddedObservables: input.map((observable) => expect.objectContaining(observable)),
    });
  });

  it('skips repeats within the request, in the case field and in the type', async () => {
    const { apply, caseService, observableService, expectOneAddAction } = setup();
    const [inField, inType, fresh] = hosts(3);
    caseService.getCase.mockResolvedValue({
      ...theCase,
      attributes: { ...theCase.attributes, observables: [stored(inField)] },
    });
    observableService.getter.findExisting.mockResolvedValue([stored(inType)]);

    const repeat = { ...fresh, description: 'same key, other description' };

    const result = await apply([inField, fresh, repeat, inType]);

    expect(observableService.getter.findExisting).toHaveBeenCalledWith(caseId, [fresh, inType]);
    expect(result).toMatchObject({
      status: 'added',
      newlyAddedObservables: [expect.objectContaining(fresh)],
    });
    expect(result.skipped).toEqual({ duplicates: [inField, repeat, inType], overLimit: [] });
    expectOneAddAction(1);
  });

  it('adds only what fits under the limit, counting both stores', async () => {
    const { apply, caseService, observableService, childLog, expectOneAddAction } = setup();
    caseService.getCase.mockResolvedValue({
      ...theCase,
      attributes: { ...theCase.attributes, observables: [stored(host('field.example'))] },
    });
    observableService.getter.countForCase.mockResolvedValue(MAX_STORED_OBSERVABLES_PER_CASE - 3);
    const input = hosts(4);

    const result = await apply(input);

    expect(result).toMatchObject({
      status: 'added',
      newlyAddedObservables: input.slice(0, 2).map((item) => expect.objectContaining(item)),
    });
    expect(result.skipped).toEqual({ duplicates: [], overLimit: input.slice(2) });
    expectOneAddAction(2);
    expect(childLog.debug).toHaveBeenCalledWith(
      `Case ${caseId} reached the observable limit of ${MAX_STORED_OBSERVABLES_PER_CASE}; skipped 2.`
    );
  });

  it.each([
    { name: 'a full case', count: MAX_STORED_OBSERVABLES_PER_CASE, reason: 'limit_reached' },
    { name: 'values already stored', count: 1, reason: 'nothing_new' },
  ])('skips $name without changing the case', async ({ count, reason }) => {
    const { apply, caseService, observableService, createUserAction } = setup();
    const [observable] = hosts(1);
    observableService.getter.countForCase.mockResolvedValue(count);
    if (reason === 'nothing_new') {
      observableService.getter.findExisting.mockResolvedValue([stored(observable)]);
    }

    await expect(apply([observable])).resolves.toEqual({
      status: 'skipped',
      reason,
      skipped:
        reason === 'nothing_new'
          ? { duplicates: [observable], overLimit: [] }
          : { duplicates: [], overLimit: [observable] },
    });
    expect(observableService.bulkCreate).not.toHaveBeenCalled();
    expect(caseService.patchCase).not.toHaveBeenCalled();
    expect(createUserAction).not.toHaveBeenCalled();
  });

  it('writes 1,000 a batch in request order, then updates the case and records one action', async () => {
    const { apply, caseService, observableService, expectOneAddAction } = setup();
    const input = hosts(2 * MAX_OBSERVABLES_PER_WRITE_CHUNK + 1);

    const result = await apply(input);

    const batches = observableService.bulkCreate.mock.calls.map(([{ observables }]) => observables);
    expect(batches.map((batch) => batch.length)).toEqual([
      MAX_OBSERVABLES_PER_WRITE_CHUNK,
      MAX_OBSERVABLES_PER_WRITE_CHUNK,
      1,
    ]);
    const createdAt = batches.flat().map((observable) => observable.createdAt);
    expect([...createdAt].sort()).toEqual(createdAt);
    expect(new Set(createdAt).size).toBe(input.length);
    expect(caseService.patchCase).toHaveBeenCalledTimes(1);
    expectOneAddAction(input.length);
    expect(result).toMatchObject({ status: 'added' });
  });

  it('lists a repeat of a value an earlier batch saved, or found stored, as a repeat', async () => {
    const { apply, observableService } = setup();
    const input = hosts(MAX_OBSERVABLES_PER_WRITE_CHUNK);
    const inType = host('stored.example');
    observableService.getter.findExisting.mockResolvedValueOnce([stored(inType)]);
    const laterBatch = [input[0], inType, host('fresh.example')];

    const result = await apply([...input.slice(0, -1), inType, ...laterBatch]);

    expect(result).toMatchObject({ status: 'added' });
    expect(result.skipped).toEqual({ duplicates: [inType, input[0], inType], overLimit: [] });
  });

  it('counts what earlier batches saved toward the limit', async () => {
    const { apply, observableService, createdIds, childLog, expectOneAddAction } = setup();
    const room = MAX_OBSERVABLES_PER_WRITE_CHUNK + 500;
    observableService.getter.countForCase.mockImplementation(
      async () => MAX_STORED_OBSERVABLES_PER_CASE - room + createdIds().length
    );
    const input = hosts(3 * MAX_OBSERVABLES_PER_WRITE_CHUNK);

    const result = await apply(input);

    // The first batch fits, the second fits in part, and the third finds the case full.
    const batches = observableService.bulkCreate.mock.calls.map(([{ observables }]) => observables);
    expect(batches.map((batch) => batch.length)).toEqual([MAX_OBSERVABLES_PER_WRITE_CHUNK, 500]);
    expect(batches.flat().map(({ value }) => value)).toEqual(
      input.slice(0, room).map(({ value }) => value)
    );
    expectOneAddAction(room);
    expect(result).toMatchObject({
      status: 'added',
      caseWithPatch: { attributes: { total_observables: MAX_STORED_OBSERVABLES_PER_CASE } },
    });
    expect(childLog.debug).toHaveBeenCalledWith(
      `Case ${caseId} reached the observable limit of ${MAX_STORED_OBSERVABLES_PER_CASE}; skipped ${
        input.length - room
      }.`
    );
  });

  it('saves the observables of a bulk add as objects', async () => {
    const { clientArgs, caseService, createdIds, announcedIds, expectOneAddAction } = setup();
    const input = hosts(2);

    await bulkAddObservables({ caseId, observables: input }, clientArgs, createCasesClientMock());

    expect(createdIds()).toHaveLength(input.length);
    expect(announcedIds()).toEqual(createdIds());
    expect(caseService.patchCase.mock.calls[0][0].updatedAttributes).not.toHaveProperty(
      'observables'
    );
    expectOneAddAction(input.length);
  });

  it('records and announces what a failed request saved, then rethrows', async () => {
    const {
      apply,
      clientArgs,
      caseService,
      observableService,
      createdIds,
      announcedIds,
      expectOneAddAction,
    } = setup();
    const input = hosts(MAX_OBSERVABLES_PER_WRITE_CHUNK + 60);
    observableService.bulkCreate
      .mockImplementationOnce(async ({ observables }) => asCreated(observables))
      .mockImplementationOnce(async ({ observables }) => {
        throw new ObservableBulkCreateError(
          asCreated(observables.slice(0, 55)),
          Boom.serverUnavailable('unavailable')
        );
      });

    await expect(apply(input)).rejects.toThrow('unavailable');

    const saved = createdIds().slice(0, MAX_OBSERVABLES_PER_WRITE_CHUNK + 55);
    expect(caseService.patchCase).toHaveBeenCalledTimes(1);
    expectOneAddAction(saved.length);
    // A retry skips these as repeats, so the failed request announces them, in full events.
    expect(announcedIds()).toEqual(saved);
    expect(clientArgs.casesEventBus.emitObservablesAdded).toHaveBeenCalledTimes(
      Math.ceil(saved.length / MAX_OBSERVABLES_PER_EVENT)
    );
  });

  it('records and announces nothing when a failed request saved nothing', async () => {
    const { apply, clientArgs, caseService, observableService, createUserAction } = setup();
    observableService.bulkCreate.mockRejectedValue(new Error('rejected'));

    await expect(apply(hosts(2))).rejects.toThrow('rejected');
    expect(caseService.patchCase).not.toHaveBeenCalled();
    expect(createUserAction).not.toHaveBeenCalled();
    expect(clientArgs.casesEventBus.emitObservablesAdded).not.toHaveBeenCalled();
  });

  it('keeps the original error when recording a partial add also fails', async () => {
    const { apply, caseService, observableService, createUserAction, childLog } = setup();
    const [saved] = hosts(1);
    observableService.bulkCreate.mockImplementation(async ({ observables }) => {
      throw new ObservableBulkCreateError(
        asCreated(observables.slice(0, 1)),
        new Error('write failed')
      );
    });
    caseService.patchCase.mockRejectedValue(new Error('patch failed'));
    createUserAction.mockRejectedValue(new Error('action failed'));

    await expect(apply([saved, host('unsaved.example')])).rejects.toThrow('write failed');
    expect(childLog.error).toHaveBeenCalledWith(
      `Failed to update the case for the 1 observables saved on case ${caseId}`,
      expect.anything()
    );
    expect(childLog.error).toHaveBeenCalledWith(
      `Failed to record the user action for the 1 observables saved on case ${caseId}`,
      expect.anything()
    );
  });

  it('records and announces a saved add whose case update keeps conflicting, and fails without asking for a retry', async () => {
    const { clientArgs, caseService, createdIds, announcedIds, expectOneAddAction, childLog } =
      setup();
    caseService.patchCase.mockRejectedValue(
      SavedObjectsErrorHelpers.createConflictError(CASE_SAVED_OBJECT, caseId)
    );

    // Not a 409: a retry would skip the saved observable as a repeat.
    await expect(
      addObservable(
        caseId,
        { observable: host('new.example') },
        clientArgs,
        createCasesClientMock()
      )
    ).rejects.toMatchObject({
      output: { statusCode: 400 },
      message: expect.stringContaining(
        `Saved 1 observable to case ${caseId}, but failed to update the case. Do not retry the request: its new observables are saved.`
      ),
    });

    expect(caseService.patchCase).toHaveBeenCalledTimes(3);
    expectOneAddAction(1);
    expect(announcedIds()).toEqual(createdIds());
    expect(childLog.error).toHaveBeenCalledWith(
      `Failed to update the case for the 1 observables saved on case ${caseId}`,
      expect.anything()
    );
  });

  it('announces a saved add whose user action fails, then says the observables are saved', async () => {
    const { apply, caseService, createUserAction, createdIds, announcedIds } = setup();
    createUserAction.mockRejectedValue(new Error('action failed'));

    await expect(apply(hosts(2))).rejects.toThrow(
      `Saved 2 observables to case ${caseId}, but failed to record the user action.`
    );

    expect(caseService.patchCase).toHaveBeenCalledTimes(1);
    expect(announcedIds()).toEqual(createdIds());
  });

  it('does not return the case when an import gives it another owner during the add', async () => {
    const { clientArgs, caseService, childLog } = setup();
    // The add is authorized against the first read; every later read sees the imported case.
    caseService.getCase.mockResolvedValueOnce(theCase).mockResolvedValue({
      ...theCase,
      attributes: { ...theCase.attributes, owner: OBSERVABILITY_OWNER },
    });
    // The import also changed the version, so the update of the authorized case conflicts.
    caseService.patchCase.mockRejectedValueOnce(
      SavedObjectsErrorHelpers.createConflictError(CASE_SAVED_OBJECT, caseId)
    );

    const error = await addObservable(
      caseId,
      { observable: host('new.example') },
      clientArgs,
      createCasesClientMock()
    ).catch((e) => e);

    expect(error.message).toContain(
      `Saved 1 observable to case ${caseId}, but failed to update the case.`
    );
    expect(childLog.error).toHaveBeenCalledWith(
      `Failed to update the case for the 1 observables saved on case ${caseId}`,
      {
        error: expect.objectContaining({
          message: expect.stringContaining(`The owner of case ${caseId} changed`),
        }),
      }
    );
    expect(caseService.patchCase).toHaveBeenCalledTimes(1);
  });

  it('writes to the case field when the setting is off', async () => {
    const { apply, caseService, observableService } = setup({ typeWrites: false });
    const [observable] = hosts(1);

    await apply([observable]);

    expect(observableService.bulkCreate).not.toHaveBeenCalled();
    expect(caseService.patchCase.mock.calls[0][0].updatedAttributes.observables).toEqual([
      expect.objectContaining(observable),
    ]);
  });

  it.each([
    { typeWrites: true, limit: MAX_STORED_OBSERVABLES_PER_CASE },
    { typeWrites: false, limit: 50 },
  ])(
    'rejects a single add to a full case with the active limit (type writes: $typeWrites)',
    async ({ typeWrites, limit }) => {
      const { clientArgs, observableService } = setup({ typeWrites });
      observableService.getter.countForCase.mockResolvedValue(limit);

      await expect(
        addObservable(
          caseId,
          { observable: host('new.example') },
          clientArgs,
          createCasesClientMock()
        )
      ).rejects.toThrow(`Max ${limit} observables per case is allowed.`);
    }
  );

  it('keeps the status of a failed create', async () => {
    const { clientArgs, observableService } = setup();
    observableService.bulkCreate.mockRejectedValue(
      new ObservableBulkCreateError([], Boom.serverUnavailable('unavailable'))
    );

    await expect(
      addObservable(
        caseId,
        { observable: host('new.example') },
        clientArgs,
        createCasesClientMock()
      )
    ).rejects.toMatchObject({ output: { statusCode: 503 } });
  });
});
