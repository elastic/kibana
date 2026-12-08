/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { addObservable, applyObservablesToCase, bulkAddObservables } from './observables';
import { toObservablesWriteMode } from './observables_write_mode';
import { createCasesClientMock, createCasesClientMockArgs } from '../mocks';
import { mockCases } from '../../mocks';
import {
  MAX_OBSERVABLES_PER_CASE,
  MAX_STORED_OBSERVABLES_PER_CASE,
  OBSERVABLE_TYPE_HOSTNAME,
  OBSERVABLE_TYPE_IPV4,
} from '../../../common/constants';
import type { ObservablePost } from '../../../common/types/api';
import type { Observable } from '../../../common/types/domain';
import { UserActionTypes } from '../../../common/types/domain/user_action/v1';
import type { ObservableService } from '../../services/observables';

const caseSO = mockCases[0];

const mockCasesClient = createCasesClientMock();
const mockClientArgs = createCasesClientMockArgs();
const {
  getObservablesWriteMode: mockGetObservablesWriteMode,
  logger: mockLogger,
  services: {
    caseService: mockCaseService,
    licensingService: mockLicensingService,
    observableService: mockObservableService,
    userActionService: mockUserActionService,
  },
} = mockClientArgs;
const { getter: mockObservableGetter } = mockObservableService;

const ipv4Post = (value: string): ObservablePost => ({
  typeKey: OBSERVABLE_TYPE_IPV4.key,
  value,
  description: null,
});
const ipv4Posts = (count: number, prefix = '10'): ObservablePost[] =>
  Array.from({ length: count }, (_, i) =>
    ipv4Post(`${prefix}.${Math.floor(i / 65_536)}.${Math.floor(i / 256) % 256}.${i % 256}`)
  );

const fieldObservable = (
  value: string,
  typeKey: string = OBSERVABLE_TYPE_IPV4.key
): Observable => ({
  id: `field-${value}`,
  typeKey,
  value,
  description: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
});

const withFieldObservables = (observables: Observable[]) => ({
  ...caseSO,
  attributes: { ...caseSO.attributes, observables },
});

/** Makes the observable service mocks act on an in-memory `cases-observables` store of the case. */
const holdInType = (initial: Observable[] = []) => {
  const stored = [...initial];
  const create: ObservableService['bulkCreate'] = async ({ observables }) => {
    const created = observables.map((observable) => ({ ...observable, updatedAt: null }));
    stored.push(...created);
    return created;
  };

  mockObservableGetter.countForCase.mockImplementation(async () => stored.length);
  mockObservableGetter.findExisting.mockImplementation(async (_caseId, keys) =>
    stored.filter(({ typeKey, value }) =>
      keys.some((key) => key.typeKey === typeKey && key.value === value)
    )
  );
  mockObservableService.bulkCreate.mockImplementation(create);

  return { stored, create };
};

const typeObservables = (count: number): Observable[] =>
  Array.from({ length: count }, (_, i) => ({
    ...fieldObservable(`held-${i}.example.com`, OBSERVABLE_TYPE_HOSTNAME.key),
    id: `type-${i}`,
  }));

const patches = () => mockCaseService.patchCase.mock.calls.map(([args]) => args);
const createdChunks = () =>
  mockObservableService.bulkCreate.mock.calls.map(([{ observables }]) => observables);

describe('saving new observables as cases-observables objects', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetObservablesWriteMode.mockResolvedValue(toObservablesWriteMode(true));
    mockLicensingService.isAtLeastPlatinum.mockResolvedValue(true);
    mockClientArgs.authorization.ensureAuthorized.mockResolvedValue(undefined);
    mockCaseService.getCase.mockReset();
    mockCaseService.getCase.mockResolvedValue(withFieldObservables([fieldObservable('10.9.9.9')]));
    mockCaseService.patchCase.mockReset();
    mockCaseService.patchCase.mockImplementation(async ({ originalCase, updatedAttributes }) => ({
      ...originalCase,
      attributes: updatedAttributes,
    }));
    mockObservableService.bulkCreate.mockReset();
    holdInType();
  });

  afterAll(() => {
    mockGetObservablesWriteMode.mockResolvedValue(toObservablesWriteMode(false));
  });

  it('saves new observables only as objects and sets the total, updated_at and updated_by on the case', async () => {
    holdInType(typeObservables(2));

    const result = await applyObservablesToCase(
      caseSO.id,
      [ipv4Post('10.0.0.1'), ipv4Post('10.0.0.2')],
      mockClientArgs
    );

    expect(createdChunks()).toEqual([
      [
        expect.objectContaining({ typeKey: OBSERVABLE_TYPE_IPV4.key, value: '10.0.0.1' }),
        expect.objectContaining({ typeKey: OBSERVABLE_TYPE_IPV4.key, value: '10.0.0.2' }),
      ],
    ]);
    expect(mockObservableService.bulkCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        caseId: caseSO.id,
        owner: caseSO.attributes.owner,
        user: mockClientArgs.user,
      })
    );

    expect(patches()).toHaveLength(1);
    expect(patches()[0].updatedAttributes).toEqual({
      updated_at: expect.any(String),
      updated_by: mockClientArgs.user,
      // One in the field, two objects already in the type and the two added.
      total_observables: 5,
    });
    expect(patches()[0].updatedAttributes).not.toHaveProperty('observables');

    expect(result).toEqual(
      expect.objectContaining({
        status: 'added',
        newlyAddedObservables: [
          expect.objectContaining({ value: '10.0.0.1', description: null, updatedAt: null }),
          expect.objectContaining({ value: '10.0.0.2', description: null, updatedAt: null }),
        ],
        skippedRepeats: [],
        skippedOverLimit: [],
        maxPerCase: MAX_STORED_OBSERVABLES_PER_CASE,
      })
    );
  });

  it('records one user action with the count of observables added', async () => {
    await applyObservablesToCase(caseSO.id, ipv4Posts(3), mockClientArgs);

    expect(mockUserActionService.creator.createUserAction).toHaveBeenCalledTimes(1);
    expect(mockUserActionService.creator.createUserAction).toHaveBeenCalledWith({
      userAction: expect.objectContaining({
        type: UserActionTypes.observables,
        caseId: caseSO.id,
        payload: { observables: { count: 3, actionType: 'add' } },
      }),
    });
  });

  it('reads the write mode once per add, so a flag change never splits an add across stores', async () => {
    mockObservableService.bulkCreate.mockImplementationOnce(async (args) => {
      mockGetObservablesWriteMode.mockResolvedValue(toObservablesWriteMode(false));
      return args.observables.map((observable) => ({ ...observable, updatedAt: null }));
    });

    await applyObservablesToCase(caseSO.id, ipv4Posts(1_500), mockClientArgs);

    expect(mockGetObservablesWriteMode).toHaveBeenCalledTimes(1);
    expect(createdChunks().map((observables) => observables.length)).toEqual([1_000, 500]);
    expect(patches()[0].updatedAttributes).not.toHaveProperty('observables');
  });

  it('skips values the request repeats or either store holds, and reports them', async () => {
    holdInType([{ ...fieldObservable('10.0.0.2'), id: 'type-held' }]);

    const result = await applyObservablesToCase(
      caseSO.id,
      [ipv4Post('10.9.9.9'), ipv4Post('10.0.0.1'), ipv4Post('10.0.0.1'), ipv4Post('10.0.0.2')],
      mockClientArgs
    );

    expect(createdChunks()).toEqual([[expect.objectContaining({ value: '10.0.0.1' })]]);
    expect(result).toEqual(
      expect.objectContaining({
        status: 'added',
        skippedRepeats: [ipv4Post('10.9.9.9'), ipv4Post('10.0.0.1'), ipv4Post('10.0.0.2')],
        skippedOverLimit: [],
      })
    );
    expect(mockLogger.debug).toHaveBeenCalledWith(
      `Skipped 3 observable(s) for case ${caseSO.id}: the case already holds them`
    );
  });

  it('writes nothing and reports nothing new when every value is held', async () => {
    holdInType([{ ...fieldObservable('10.0.0.1'), id: 'type-held' }]);

    const result = await applyObservablesToCase(
      caseSO.id,
      [ipv4Post('10.9.9.9'), ipv4Post('10.0.0.1')],
      mockClientArgs
    );

    expect(result).toEqual(
      expect.objectContaining({ status: 'skipped', reason: 'nothing_new', skippedOverLimit: [] })
    );
    expect(mockObservableService.bulkCreate).not.toHaveBeenCalled();
    expect(mockCaseService.patchCase).not.toHaveBeenCalled();
    expect(mockUserActionService.creator.createUserAction).not.toHaveBeenCalled();
  });

  it('counts both stores against the limit of 10,000 and reports what did not fit', async () => {
    // One in the field and 9,997 in the type leave room for two.
    holdInType(typeObservables(MAX_STORED_OBSERVABLES_PER_CASE - 3));

    const result = await applyObservablesToCase(caseSO.id, ipv4Posts(5), mockClientArgs);

    expect(createdChunks()).toEqual([
      [
        expect.objectContaining({ value: ipv4Posts(5)[0].value }),
        expect.objectContaining({ value: ipv4Posts(5)[1].value }),
      ],
    ]);
    expect(patches()[0].updatedAttributes.total_observables).toBe(MAX_STORED_OBSERVABLES_PER_CASE);
    expect(result).toEqual(
      expect.objectContaining({
        status: 'added',
        skippedRepeats: [],
        skippedOverLimit: ipv4Posts(5).slice(2),
      })
    );
    expect(mockLogger.warn).toHaveBeenCalledWith(
      `Skipped 3 observable(s) for case ${caseSO.id}: the case holds the maximum of 10000 observables`
    );
  });

  it('reports the limit and writes nothing when the case is full', async () => {
    holdInType(typeObservables(MAX_STORED_OBSERVABLES_PER_CASE - 1));

    const result = await applyObservablesToCase(caseSO.id, [ipv4Post('10.0.0.1')], mockClientArgs);

    expect(result).toEqual({
      status: 'skipped',
      reason: 'limit_reached',
      skippedRepeats: [],
      skippedOverLimit: [ipv4Post('10.0.0.1')],
      maxPerCase: MAX_STORED_OBSERVABLES_PER_CASE,
    });
    expect(mockObservableService.bulkCreate).not.toHaveBeenCalled();
    expect(mockCaseService.patchCase).not.toHaveBeenCalled();
  });

  it('reports a held value as a repeat even when the case is full', async () => {
    holdInType([
      { ...fieldObservable('10.0.0.1'), id: 'type-held' },
      ...typeObservables(MAX_STORED_OBSERVABLES_PER_CASE - 2),
    ]);

    const result = await applyObservablesToCase(caseSO.id, [ipv4Post('10.0.0.1')], mockClientArgs);

    expect(result).toEqual(
      expect.objectContaining({
        status: 'skipped',
        reason: 'nothing_new',
        skippedRepeats: [ipv4Post('10.0.0.1')],
      })
    );
  });

  describe('in chunks of 1,000', () => {
    it('looks up, counts and writes each chunk', async () => {
      await applyObservablesToCase(caseSO.id, ipv4Posts(2_500), mockClientArgs);

      expect(mockObservableGetter.findExisting.mock.calls.map(([, keys]) => keys.length)).toEqual([
        1_000, 1_000, 500,
      ]);
      expect(mockObservableGetter.countForCase).toHaveBeenCalledTimes(4);
      expect(createdChunks().map((observables) => observables.length)).toEqual([1_000, 1_000, 500]);
      expect(mockUserActionService.creator.createUserAction).toHaveBeenCalledTimes(1);
      expect(patches()).toHaveLength(1);
      expect(patches()[0].updatedAttributes.total_observables).toBe(2_501);
    });

    it('stamps the observables one millisecond apart in request order, across chunks', async () => {
      const posts = ipv4Posts(1_500);

      await applyObservablesToCase(caseSO.id, posts, mockClientArgs);

      const created = createdChunks().flat();
      expect(created.map(({ value }) => value)).toEqual(posts.map(({ value }) => value));
      const times = created.map(({ createdAt }) => Date.parse(createdAt));
      times.slice(1).forEach((time, i) => {
        expect(time - times[i]).toBeGreaterThanOrEqual(1);
      });
      expect(new Set(created.map(({ id }) => id)).size).toBe(posts.length);
    });

    it('counts the chunks already written against the limit', async () => {
      // One in the field and 8,999 in the type leave room for 1,000: the first chunk fills the case.
      holdInType(typeObservables(MAX_STORED_OBSERVABLES_PER_CASE - 1_001));
      const posts = ipv4Posts(2_500);

      const result = await applyObservablesToCase(caseSO.id, posts, mockClientArgs);

      expect(createdChunks().map((observables) => observables.length)).toEqual([1_000]);
      expect(result).toEqual(
        expect.objectContaining({ status: 'added', skippedOverLimit: posts.slice(1_000) })
      );
      expect(result.status === 'added' && result.newlyAddedObservables).toHaveLength(1_000);
    });
  });

  describe('when a write fails', () => {
    const writeError = new Error('bulk create failed');

    it('retries the chunk with the same ids', async () => {
      const { stored } = holdInType();
      mockObservableService.bulkCreate.mockRejectedValueOnce(writeError);

      const result = await applyObservablesToCase(caseSO.id, ipv4Posts(2), mockClientArgs);

      expect(mockObservableService.bulkCreate).toHaveBeenCalledTimes(2);
      const [[firstAttempt], [secondAttempt]] = mockObservableService.bulkCreate.mock.calls;
      expect(secondAttempt.observables).toEqual(firstAttempt.observables);
      expect(stored).toHaveLength(2);
      expect(result.status).toBe('added');
    });

    it('records the chunks already written, then throws, when a chunk fails three times', async () => {
      const { create } = holdInType();
      mockObservableService.bulkCreate
        .mockImplementationOnce(create)
        .mockRejectedValueOnce(writeError)
        .mockRejectedValueOnce(writeError)
        .mockRejectedValueOnce(writeError);

      await expect(
        applyObservablesToCase(caseSO.id, ipv4Posts(1_500), mockClientArgs)
      ).rejects.toThrow(writeError);

      expect(mockObservableService.bulkCreate).toHaveBeenCalledTimes(4);
      expect(patches()).toHaveLength(1);
      expect(patches()[0].updatedAttributes.total_observables).toBe(1_001);
      expect(mockUserActionService.creator.createUserAction).toHaveBeenCalledWith({
        userAction: expect.objectContaining({
          payload: { observables: { count: 1_000, actionType: 'add' } },
        }),
      });
    });

    it('keeps an add whose case update keeps conflicting with other writers, and logs it', async () => {
      mockCaseService.patchCase.mockRejectedValue(
        SavedObjectsErrorHelpers.createConflictError('cases', caseSO.id)
      );

      const result = await applyObservablesToCase(caseSO.id, ipv4Posts(2), mockClientArgs);

      expect(mockCaseService.patchCase).toHaveBeenCalledTimes(3);
      expect(result.status).toBe('added');
      expect(mockUserActionService.creator.createUserAction).toHaveBeenCalledTimes(1);
      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining(
          `Saved 2 observable(s) for case ${caseSO.id} without updating the case`
        )
      );
    });

    it('updates the case from a fresh read, not the version read before the writes', async () => {
      const staleCase = { ...withFieldObservables([]), version: 'before-writes' };
      const freshCase = { ...withFieldObservables([]), version: 'after-writes' };
      mockCaseService.getCase.mockResolvedValueOnce(staleCase).mockResolvedValue(freshCase);

      await applyObservablesToCase(caseSO.id, ipv4Posts(1), mockClientArgs);

      expect(patches().map(({ version }) => version)).toEqual(['after-writes']);
    });

    it('fails, rather than keeping the add, when the case owner changes during the add', async () => {
      mockCaseService.getCase.mockResolvedValueOnce(withFieldObservables([])).mockResolvedValue({
        ...withFieldObservables([]),
        attributes: { ...caseSO.attributes, observables: [], owner: 'observability' },
      });

      await expect(applyObservablesToCase(caseSO.id, ipv4Posts(1), mockClientArgs)).rejects.toThrow(
        'changed while its observables were being saved'
      );
      expect(mockCaseService.patchCase).not.toHaveBeenCalled();
    });

    it('throws the chunk error, not a later case update error', async () => {
      const { create } = holdInType();
      mockObservableService.bulkCreate.mockImplementationOnce(create).mockRejectedValue(writeError);
      mockCaseService.patchCase.mockRejectedValue(new Error('case update failed'));

      await expect(
        applyObservablesToCase(caseSO.id, ipv4Posts(1_500), mockClientArgs)
      ).rejects.toThrow(writeError);
    });

    it('throws without writing the case when nothing was written', async () => {
      mockObservableService.bulkCreate.mockRejectedValue(writeError);

      await expect(applyObservablesToCase(caseSO.id, ipv4Posts(2), mockClientArgs)).rejects.toThrow(
        writeError
      );

      expect(mockObservableService.bulkCreate).toHaveBeenCalledTimes(3);
      expect(mockCaseService.patchCase).not.toHaveBeenCalled();
      expect(mockUserActionService.creator.createUserAction).not.toHaveBeenCalled();
    });
  });

  describe('addObservable', () => {
    const add = (value: string) =>
      addObservable(caseSO.id, { observable: ipv4Post(value) }, mockClientArgs, mockCasesClient);

    it('rejects a value either store holds', async () => {
      holdInType([{ ...fieldObservable('10.0.0.1'), id: 'type-held' }]);

      await expect(add('10.0.0.1')).rejects.toThrow('Invalid duplicated observables in request.');
      await expect(add('10.9.9.9')).rejects.toThrow('Invalid duplicated observables in request.');
    });

    it('rejects an observable over the limit of 10,000', async () => {
      holdInType(typeObservables(MAX_STORED_OBSERVABLES_PER_CASE - 1));

      await expect(add('10.0.0.1')).rejects.toThrow('Max 10000 observables per case is allowed.');
    });
  });

  describe('bulkAddObservables', () => {
    const bulkAdd = (observables: ObservablePost[]) =>
      bulkAddObservables({ caseId: caseSO.id, observables }, mockClientArgs, mockCasesClient);

    it('sends the first 50 of the observables added in the trigger', async () => {
      await bulkAdd(ipv4Posts(60));

      const [{ observables: created }] = mockObservableService.bulkCreate.mock.calls[0];
      expect(mockClientArgs.casesEventBus.emitObservablesAdded).toHaveBeenCalledWith(
        mockClientArgs.request,
        expect.objectContaining({
          observableIds: created.slice(0, MAX_OBSERVABLES_PER_CASE).map(({ id }) => id),
          observableTypeKeys: Array(MAX_OBSERVABLES_PER_CASE).fill(OBSERVABLE_TYPE_IPV4.key),
        })
      );
    });

    it('says the case is full when nothing fits', async () => {
      holdInType(typeObservables(MAX_STORED_OBSERVABLES_PER_CASE - 1));

      await expect(bulkAdd([ipv4Post('10.0.0.1')])).rejects.toThrow(
        'Max 10000 observables per case is allowed.'
      );
    });

    it('says the observables are repeats when the case holds them all', async () => {
      await expect(bulkAdd([ipv4Post('10.9.9.9')])).rejects.toThrow(
        'Invalid duplicated observables in request.'
      );
    });
  });

  describe('with the flag off', () => {
    beforeEach(() => {
      mockGetObservablesWriteMode.mockResolvedValue(toObservablesWriteMode(false));
    });

    it('adds to the case field with the limit of 50, and writes no objects', async () => {
      holdInType(typeObservables(2));

      const result = await applyObservablesToCase(caseSO.id, ipv4Posts(60), mockClientArgs);

      expect(mockObservableService.bulkCreate).not.toHaveBeenCalled();
      expect(patches()[0].updatedAttributes).toEqual({
        observables: expect.any(Array),
        total_observables: MAX_OBSERVABLES_PER_CASE,
      });
      // 50 minus the one in the field and the two objects.
      expect(patches()[0].updatedAttributes.observables).toHaveLength(48);
      expect(result).toEqual(
        expect.objectContaining({
          status: 'added',
          skippedOverLimit: ipv4Posts(60).slice(47),
          maxPerCase: MAX_OBSERVABLES_PER_CASE,
        })
      );
    });
  });
});
