/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { SavedObjectBulkResult } from '@kbn/core/server';
import { savedObjectsClientMock } from '@kbn/core/server/mocks';
import { serializerMock } from '@kbn/core-saved-objects-base-server-mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { CASE_OBSERVABLE_SAVED_OBJECT, CASE_SAVED_OBJECT } from '../../../common/constants';
import { CASE_REF_NAME } from '../../common/constants';
import type { ObservableToCreate } from '.';
import { ObservableBulkCreateError, ObservableService } from '.';
import type { ObservableGetter } from './operations/get';
import {
  attributes,
  bulkResponse,
  CASE_ID,
  errorResult,
  NAMESPACE,
  savedObject,
  user,
} from './test_utils';

const toCreate = (index: number): ObservableToCreate => ({
  id: `observable-${index}`,
  typeKey: 'observable-type-ipv4',
  value: `10.0.0.${index}`,
  description: null,
  createdAt: '2026-11-06T09:30:00.000Z',
});

describe('ObservableService', () => {
  const unsecuredSavedObjectsClient = savedObjectsClientMock.create();
  const savedObjectsSerializer = serializerMock.create();
  const log = loggerMock.create();
  let service: ObservableService;

  beforeEach(() => {
    jest.clearAllMocks();

    service = new ObservableService({
      log,
      unsecuredSavedObjectsClient,
      savedObjectsSerializer,
      namespace: NAMESPACE,
    });
  });

  it("reads through its getter in the request's space", async () => {
    unsecuredSavedObjectsClient.search.mockResolvedValueOnce({
      took: 1,
      timed_out: false,
      _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
      hits: { total: { value: 3, relation: 'eq' }, hits: [] },
    });

    await expect(service.getter.countForCase(CASE_ID)).resolves.toBe(3);
    expect(unsecuredSavedObjectsClient.search).toHaveBeenCalledWith(
      expect.objectContaining({ type: CASE_OBSERVABLE_SAVED_OBJECT, namespaces: [NAMESPACE] })
    );
  });

  describe('bulkCreate', () => {
    const twoChunks = Array.from({ length: 1_001 }, (_, index) => toCreate(index));
    const failureOf = (write: Promise<unknown>): Promise<ObservableBulkCreateError> =>
      write.then(
        () => {
          throw new Error('Expected the bulk create to fail');
        },
        (error: ObservableBulkCreateError) => error
      );

    let waitUntilSearchable: jest.SpiedFunction<ObservableGetter['waitUntilSearchable']>;

    beforeEach(() => {
      unsecuredSavedObjectsClient.bulkCreate.mockImplementation(async (objects) => ({
        saved_objects: objects.map(({ id, type, attributes: attrs, references }) => ({
          id: id ?? '',
          type,
          attributes: attrs,
          references: references ?? [],
        })),
      }));
      waitUntilSearchable = jest
        .spyOn(service.getter, 'waitUntilSearchable')
        .mockResolvedValue(true);
    });

    it('writes each observable under its id, referencing the case', async () => {
      const result = await service.bulkCreate({
        caseId: CASE_ID,
        owner: 'securitySolution',
        observables: [{ ...toCreate(1), description: 'from an alert' }],
        user,
      });

      expect(unsecuredSavedObjectsClient.bulkCreate).toHaveBeenCalledWith(
        [
          {
            type: CASE_OBSERVABLE_SAVED_OBJECT,
            id: 'observable-1',
            attributes: attributes({ value: '10.0.0.1', description: 'from an alert' }),
            references: [{ type: CASE_SAVED_OBJECT, name: CASE_REF_NAME, id: CASE_ID }],
          },
        ],
        { refresh: 'wait_for' }
      );
      expect(result).toEqual([
        {
          id: 'observable-1',
          typeKey: 'observable-type-ipv4',
          value: '10.0.0.1',
          description: 'from an alert',
          createdAt: '2026-11-06T09:30:00.000Z',
          updatedAt: null,
        },
      ]);
      expect(log.debug).toHaveBeenCalledWith(
        'Attempting to bulk create 1 observables on case case-1'
      );
    });

    it('writes at most 1,000 objects per request and waits for each refresh', async () => {
      const result = await service.bulkCreate({
        caseId: CASE_ID,
        owner: 'securitySolution',
        observables: twoChunks,
        user,
      });

      const { calls } = unsecuredSavedObjectsClient.bulkCreate.mock;
      expect(calls).toHaveLength(2);
      expect(calls[0][0]).toHaveLength(1_000);
      expect(calls[0][1]).toEqual({ refresh: 'wait_for' });
      expect(calls[1][0]).toHaveLength(1);
      expect(calls[1][1]).toEqual({ refresh: 'wait_for' });
      expect(result.map(({ id }) => id)).toEqual(twoChunks.map(({ id }) => id));
      expect(waitUntilSearchable).not.toHaveBeenCalled();
    });

    it('counts an id an earlier attempt already created (409) as created once a search returns it', async () => {
      unsecuredSavedObjectsClient.bulkCreate.mockResolvedValueOnce(
        bulkResponse([errorResult('observable-1', 409, 'Saved object conflict')])
      );

      const result = await service.bulkCreate({
        caseId: CASE_ID,
        owner: 'securitySolution',
        observables: [toCreate(1)],
        user,
      });

      expect(result.map(({ id }) => id)).toEqual(['observable-1']);
      expect(unsecuredSavedObjectsClient.bulkCreate).toHaveBeenCalledTimes(1);
      expect(waitUntilSearchable).toHaveBeenCalledWith(['observable-1']);
      expect(log.warn).not.toHaveBeenCalled();
    });

    it.each([
      ['does not return the objects in time', () => waitUntilSearchable.mockResolvedValue(false)],
      ['fails', () => waitUntilSearchable.mockRejectedValue(new Error('search failed'))],
    ])(
      'keeps an id a 409 confirmed as created, with a warning, when the search for it %s',
      async (_, arrange) => {
        arrange();
        unsecuredSavedObjectsClient.bulkCreate.mockResolvedValueOnce(
          bulkResponse([errorResult('observable-1', 409, 'Saved object conflict')])
        );

        const result = await service.bulkCreate({
          caseId: CASE_ID,
          owner: 'securitySolution',
          observables: [toCreate(1)],
          user,
        });

        expect(result.map(({ id }) => id)).toEqual(['observable-1']);
        expect(log.warn).toHaveBeenCalledWith(
          "1 observables an earlier attempt saved on case case-1 are not searchable yet, so the case's observable count can miss them"
        );
      }
    );

    it('writes only the failed objects again, under the same ids', async () => {
      unsecuredSavedObjectsClient.bulkCreate.mockResolvedValueOnce(
        bulkResponse([
          savedObject('observable-1'),
          errorResult('observable-2', 429, 'Too many requests'),
        ])
      );

      const result = await service.bulkCreate({
        caseId: CASE_ID,
        owner: 'securitySolution',
        observables: [toCreate(1), toCreate(2)],
        user,
      });

      const { calls } = unsecuredSavedObjectsClient.bulkCreate.mock;
      expect(calls).toHaveLength(2);
      expect(calls[1][0].map(({ id }) => id)).toEqual(['observable-2']);
      expect(result.map(({ id }) => id)).toEqual(['observable-1', 'observable-2']);
    });

    it('writes the whole batch again after the request fails, counting a 409 as created', async () => {
      unsecuredSavedObjectsClient.bulkCreate
        .mockRejectedValueOnce(new Error('socket hang up'))
        .mockResolvedValueOnce(
          bulkResponse([
            errorResult('observable-1', 409, 'Saved object conflict'),
            savedObject('observable-2'),
          ])
        );

      const result = await service.bulkCreate({
        caseId: CASE_ID,
        owner: 'securitySolution',
        observables: [toCreate(1), toCreate(2)],
        user,
      });

      const { calls } = unsecuredSavedObjectsClient.bulkCreate.mock;
      expect(calls).toHaveLength(2);
      expect(calls[1][0].map(({ id }) => id)).toEqual(['observable-1', 'observable-2']);
      expect(result.map(({ id }) => id)).toEqual(['observable-1', 'observable-2']);
      expect(waitUntilSearchable).toHaveBeenCalledWith(['observable-1']);
    });

    it('does not write the next batch after a batch fails three times', async () => {
      unsecuredSavedObjectsClient.bulkCreate.mockImplementation(async (objects) =>
        bulkResponse(
          objects.map(({ id = '' }) =>
            id === 'observable-0'
              ? errorResult(id, 400, 'mapper_parsing_exception')
              : savedObject(id)
          )
        )
      );

      const error = await failureOf(
        service.bulkCreate({
          caseId: CASE_ID,
          owner: 'securitySolution',
          observables: twoChunks,
          user,
        })
      );

      expect(error).toBeInstanceOf(ObservableBulkCreateError);
      expect(error.message).toBe(
        'Failed to create 1 observables: observable-0: mapper_parsing_exception'
      );
      expect(error.created).toHaveLength(999);
      const { calls } = unsecuredSavedObjectsClient.bulkCreate.mock;
      expect(calls.map(([objects]) => objects.length)).toEqual([1_000, 1, 1]);
    });

    it("keeps a failed request's error and reports nothing created after three attempts", async () => {
      const requestError = Boom.serverUnavailable('no shard available');
      unsecuredSavedObjectsClient.bulkCreate.mockRejectedValue(requestError);

      const error = await failureOf(
        service.bulkCreate({
          caseId: CASE_ID,
          owner: 'securitySolution',
          observables: [toCreate(1)],
          user,
        })
      );

      expect(error).toBeInstanceOf(ObservableBulkCreateError);
      expect(error.created).toEqual([]);
      expect(error.cause).toBe(requestError);
      expect(Boom.isBoom(error) && error.output.statusCode).toBe(503);
      expect(unsecuredSavedObjectsClient.bulkCreate).toHaveBeenCalledTimes(3);
    });

    it('names at most 10 failed ids in the error', async () => {
      const many = Array.from({ length: 12 }, (_, index) => toCreate(index));
      unsecuredSavedObjectsClient.bulkCreate.mockImplementation(async (objects) =>
        bulkResponse(objects.map(({ id = '' }) => errorResult(id, 400, 'bad')))
      );

      await expect(
        service.bulkCreate({ caseId: CASE_ID, owner: 'securitySolution', observables: many, user })
      ).rejects.toThrow(/^Failed to create 12 observables: (observable-\d+: bad; ){10}and 2 more$/);
    });

    /**
     * FAILURE SCENARIO: Observable objects fail to index
     * Symptom: The request that adds observables fails with a 500
     * Log signature: `Failed to bulk create 2 observables on case case-1: Error: Failed to create 1 observables`
     * Trigger: Elasticsearch rejects an object (anything but a 409) on all three attempts
     * Recovery: The caller retries the request; observables already created are skipped as repeats
     */
    it('throws and logs an error when an object fails on every attempt', async () => {
      unsecuredSavedObjectsClient.bulkCreate.mockImplementation(async (objects) =>
        bulkResponse(
          objects.map(({ id = '' }) =>
            id === 'observable-2'
              ? errorResult(id, 400, 'mapper_parsing_exception')
              : savedObject(id)
          )
        )
      );

      await expect(
        service.bulkCreate({
          caseId: CASE_ID,
          owner: 'securitySolution',
          observables: [toCreate(1), toCreate(2)],
          user,
        })
      ).rejects.toThrow('Failed to create 1 observables: observable-2: mapper_parsing_exception');

      expect(log.error).toHaveBeenCalledTimes(1);
      const [message, meta] = log.error.mock.calls[0];
      expect(message).toBe(
        'Failed to bulk create 2 observables on case case-1: Error: Failed to create 1 observables: observable-2: mapper_parsing_exception'
      );
      expect(meta?.error).toBeInstanceOf(ObservableBulkCreateError);
    });
  });

  describe('update', () => {
    it('updates the object with its version and waits for the refresh', async () => {
      await service.update({
        observable: { ...savedObject('observable-1'), version: 'WzEsMV0=' },
        attributes: { value: '10.0.0.9', updated_at: '2026-11-07T09:30:00.000Z' },
      });

      expect(unsecuredSavedObjectsClient.update).toHaveBeenCalledWith(
        CASE_OBSERVABLE_SAVED_OBJECT,
        'observable-1',
        { value: '10.0.0.9', updated_at: '2026-11-07T09:30:00.000Z' },
        { version: 'WzEsMV0=', refresh: 'wait_for' }
      );
    });

    /**
     * FAILURE SCENARIO: Concurrent edit of one observable
     * Symptom: The edit request fails with a 409
     * Log signature: `Failed to update observable observable-1: Error: conflict`
     * Trigger: The object changed after the caller read its version
     * Recovery: The caller re-reads the observable and retries
     */
    it('rethrows a conflict and logs it', async () => {
      const conflict = Boom.conflict('conflict');
      unsecuredSavedObjectsClient.update.mockRejectedValueOnce(conflict);

      await expect(
        service.update({
          observable: { ...savedObject('observable-1'), version: 'v1' },
          attributes: { value: 'x' },
        })
      ).rejects.toBe(conflict);
      expect(log.error).toHaveBeenCalledWith(
        'Failed to update observable observable-1: Error: conflict',
        { error: conflict }
      );
    });
  });

  describe('bulkDelete', () => {
    it('does not call Elasticsearch with nothing to delete', async () => {
      await expect(service.bulkDelete([])).resolves.toBe(0);
      expect(unsecuredSavedObjectsClient.bulkDelete).not.toHaveBeenCalled();
    });

    it('deletes by id and counts only the ids it deleted, ignoring ones already gone', async () => {
      unsecuredSavedObjectsClient.bulkDelete.mockResolvedValueOnce({
        statuses: [
          { id: 'observable-1', type: CASE_OBSERVABLE_SAVED_OBJECT, success: true },
          { ...errorResult('observable-2', 404, 'Not found'), success: false },
        ],
      });

      await expect(
        service.bulkDelete([savedObject('observable-1'), savedObject('observable-2')])
      ).resolves.toBe(1);

      expect(unsecuredSavedObjectsClient.bulkDelete).toHaveBeenCalledWith(
        [
          { type: CASE_OBSERVABLE_SAVED_OBJECT, id: 'observable-1' },
          { type: CASE_OBSERVABLE_SAVED_OBJECT, id: 'observable-2' },
        ],
        { refresh: 'wait_for' }
      );
    });

    it('preserves confirmed deletes and failed ids, excluding 404s from both', async () => {
      unsecuredSavedObjectsClient.bulkDelete.mockResolvedValueOnce({
        statuses: [
          { id: 'deleted', type: CASE_OBSERVABLE_SAVED_OBJECT, success: true },
          { ...errorResult('gone', 404, 'Not found'), success: false },
          { ...errorResult('failed', 500, 'es down'), success: false },
        ],
      });

      await expect(
        service.bulkDelete([savedObject('deleted'), savedObject('gone'), savedObject('failed')])
      ).rejects.toMatchObject({ deletedIds: ['deleted'], failedIds: ['failed'] });
    });

    /**
     * FAILURE SCENARIO: Observable delete fails
     * Symptom: The delete request fails with a 500 and the observable is still listed
     * Log signature: `Failed to delete 1 observables: Error: Failed to delete 1 observables: observable-1: es down`
     * Trigger: The bulk delete reports a per-object failure other than 404
     * Recovery: Retry only failed objects and requested field ids that are still present
     */
    it('throws when an id fails to delete for a reason other than not found', async () => {
      unsecuredSavedObjectsClient.bulkDelete.mockResolvedValueOnce({
        statuses: [{ ...errorResult('observable-1', 500, 'es down'), success: false }],
      });

      await expect(service.bulkDelete([savedObject('observable-1')])).rejects.toThrow(
        'Failed to delete 1 observables: observable-1: es down'
      );
    });
  });

  describe('deleteForDeletedCases', () => {
    const ids = (count: number, prefix = 'observable') =>
      Array.from({ length: count }, (_, index) => `${prefix}-${index}`);
    /** A case `bulkGet` found, or failed to get with `statusCode`. */
    const caseResult = (id: string, statusCode?: number): SavedObjectBulkResult =>
      statusCode == null
        ? { id, type: CASE_SAVED_OBJECT, attributes: {}, references: [] }
        : { ...errorResult(id, statusCode, 'Error'), type: CASE_SAVED_OBJECT };

    let findIdsForCases: jest.SpiedFunction<ObservableGetter['findIdsForCases']>;

    beforeEach(() => {
      findIdsForCases = jest.spyOn(service.getter, 'findIdsForCases');
      unsecuredSavedObjectsClient.bulkGet.mockImplementation(async (objects) => ({
        saved_objects: objects.map(({ id }) => caseResult(id, 404)),
      }));
      unsecuredSavedObjectsClient.bulkDelete.mockImplementation(async (objects) => ({
        statuses: objects.map(({ id, type }) => ({ id, type, success: true })),
      }));
    });

    it('deletes a page of 1,000 at a time until a page comes back short', async () => {
      findIdsForCases
        .mockResolvedValueOnce(ids(1_000, 'first'))
        .mockResolvedValueOnce(ids(3, 'second'));

      await service.deleteForDeletedCases(['case-1', 'case-2']);

      expect(unsecuredSavedObjectsClient.bulkGet).toHaveBeenCalledWith([
        { type: CASE_SAVED_OBJECT, id: 'case-1', fields: ['owner'] },
        { type: CASE_SAVED_OBJECT, id: 'case-2', fields: ['owner'] },
      ]);
      expect(findIdsForCases).toHaveBeenCalledTimes(2);
      expect(findIdsForCases).toHaveBeenNthCalledWith(1, ['case-1', 'case-2'], 1_000);
      expect(findIdsForCases).toHaveBeenNthCalledWith(2, ['case-1', 'case-2'], 1_000);
      const { calls } = unsecuredSavedObjectsClient.bulkDelete.mock;
      expect(calls).toHaveLength(2);
      expect(calls[0][0]).toHaveLength(1_000);
      expect(calls[1][0]).toEqual(
        ids(3, 'second').map((id) => ({ type: CASE_OBSERVABLE_SAVED_OBJECT, id }))
      );
      expect(calls[1][1]).toEqual({ refresh: 'wait_for' });
      expect(log.debug).toHaveBeenCalledWith(
        'Deleted 1003 observables of deleted cases [case-1, case-2]'
      );
    });

    it('does not call bulk delete when the cases have no objects', async () => {
      findIdsForCases.mockResolvedValueOnce([]);

      await service.deleteForDeletedCases([CASE_ID]);

      expect(unsecuredSavedObjectsClient.bulkDelete).not.toHaveBeenCalled();
      expect(log.debug).toHaveBeenCalledWith('Deleted 0 observables of deleted cases [case-1]');
    });

    it('stops after a full page that deleted nothing, which the next find would return again', async () => {
      findIdsForCases.mockResolvedValue(ids(1_000));
      unsecuredSavedObjectsClient.bulkDelete.mockImplementation(async (objects) => ({
        statuses: objects.map(({ id }) => ({
          ...errorResult(id, 404, 'Not found'),
          success: false,
        })),
      }));

      await service.deleteForDeletedCases([CASE_ID]);

      expect(findIdsForCases).toHaveBeenCalledTimes(1);
      expect(log.debug).toHaveBeenCalledWith('Deleted 0 observables of deleted cases [case-1]');
    });

    it('keeps the objects of a case that still exists or could not be read', async () => {
      unsecuredSavedObjectsClient.bulkGet.mockResolvedValueOnce({
        saved_objects: [caseResult('case-1'), caseResult('case-2', 404), caseResult('case-3', 500)],
      });
      findIdsForCases.mockResolvedValueOnce(ids(3));

      await service.deleteForDeletedCases(['case-1', 'case-2', 'case-3']);

      expect(findIdsForCases).toHaveBeenCalledTimes(1);
      expect(findIdsForCases).toHaveBeenCalledWith(['case-2'], 1_000);
      expect(log.warn).toHaveBeenCalledWith(
        'Did not delete the observables of cases [case-1, case-3], which still exist or could not be read'
      );
    });

    it('does not delete anything when every case still exists', async () => {
      unsecuredSavedObjectsClient.bulkGet.mockResolvedValueOnce({
        saved_objects: [caseResult(CASE_ID)],
      });

      await service.deleteForDeletedCases([CASE_ID]);

      expect(unsecuredSavedObjectsClient.find).not.toHaveBeenCalled();
      expect(unsecuredSavedObjectsClient.bulkDelete).not.toHaveBeenCalled();
      expect(log.debug).toHaveBeenCalledWith('Deleted 0 observables of deleted cases [case-1]');
    });

    it('does not check any case when no case was deleted', async () => {
      await service.deleteForDeletedCases([]);

      expect(unsecuredSavedObjectsClient.bulkGet).not.toHaveBeenCalled();
      expect(unsecuredSavedObjectsClient.bulkDelete).not.toHaveBeenCalled();
    });

    /**
     * FAILURE SCENARIO: Observables of deleted cases keep coming back
     * Symptom: The case delete succeeds, but some of its observables stay in `.kibana_alerting_cases`
     * Log signature: `Failed to delete the observables of deleted cases [case-1], so they stay in the index: Error: Deleted 21000 observables in 21 pages, more than the cases should ever hold, and more are left`
     * Trigger: The cases hold more than twice their limit, or every page re-finds new ids
     * Recovery: None yet; the orphaned objects are invisible, because their case is gone
     */
    it('deletes a case that concurrent adds took past its limit', async () => {
      findIdsForCases.mockImplementation(async () =>
        findIdsForCases.mock.calls.length <= 11 ? ids(1_000) : ids(500)
      );

      await service.deleteForDeletedCases([CASE_ID]);

      expect(findIdsForCases).toHaveBeenCalledTimes(12);
      expect(log.debug).toHaveBeenCalledWith('Deleted 11500 observables of deleted cases [case-1]');
    });

    it('stops and logs an error after twice the pages the cases can hold', async () => {
      findIdsForCases.mockImplementation(async () => ids(1_000));

      await expect(service.deleteForDeletedCases([CASE_ID])).resolves.toBeUndefined();

      expect(findIdsForCases).toHaveBeenCalledTimes(21);
      expect(log.error).toHaveBeenCalledWith(
        'Failed to delete the observables of deleted cases [case-1], so they stay in the index: Error: Deleted 21000 observables in 21 pages, more than the cases should ever hold, and more are left',
        { error: expect.any(Error) }
      );
    });

    it('logs an error and resolves when checking that the cases are deleted fails', async () => {
      const error = new Error('es down');
      unsecuredSavedObjectsClient.bulkGet.mockRejectedValueOnce(error);

      await expect(service.deleteForDeletedCases([CASE_ID])).resolves.toBeUndefined();

      expect(findIdsForCases).not.toHaveBeenCalled();
      expect(log.error).toHaveBeenCalledWith(
        'Failed to delete the observables of deleted cases [case-1], so they stay in the index: Error: es down',
        { error }
      );
    });

    /**
     * FAILURE SCENARIO: Observables of deleted cases cannot be deleted
     * Symptom: The case delete succeeds, but its observables stay in `.kibana_alerting_cases`
     * Log signature: `Failed to delete the observables of deleted cases [case-1], so they stay in the index: Error: Failed to delete 1 observables: observable-0: es down`
     * Trigger: Elasticsearch fails a find or a page of the delete
     * Recovery: None yet; the orphaned objects are invisible, because their case is gone
     */
    it('logs an error and resolves when an object fails to delete for a reason other than not found', async () => {
      findIdsForCases.mockResolvedValueOnce(ids(1));
      unsecuredSavedObjectsClient.bulkDelete.mockResolvedValueOnce({
        statuses: [{ ...errorResult('observable-0', 500, 'es down'), success: false }],
      });

      await expect(service.deleteForDeletedCases([CASE_ID])).resolves.toBeUndefined();

      expect(log.error).toHaveBeenCalledWith(
        'Failed to delete the observables of deleted cases [case-1], so they stay in the index: Error: Failed to delete 1 observables: observable-0: es down',
        { error: expect.any(Error) }
      );
    });

    it('logs an error and resolves when finding the objects fails', async () => {
      const error = new Error('es down');
      findIdsForCases.mockRejectedValueOnce(error);

      await expect(service.deleteForDeletedCases([CASE_ID])).resolves.toBeUndefined();

      expect(unsecuredSavedObjectsClient.bulkDelete).not.toHaveBeenCalled();
      expect(log.error).toHaveBeenCalledWith(
        'Failed to delete the observables of deleted cases [case-1], so they stay in the index: Error: es down',
        { error }
      );
    });
  });
});
