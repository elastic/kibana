/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { savedObjectsClientMock } from '@kbn/core/server/mocks';
import { serializerMock } from '@kbn/core-saved-objects-base-server-mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { CASE_OBSERVABLE_SAVED_OBJECT, CASE_SAVED_OBJECT } from '../../../common/constants';
import { CASE_REF_NAME } from '../../common/constants';
import type { ObservableToCreate } from '.';
import { ObservableService } from '.';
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

    beforeEach(() => {
      unsecuredSavedObjectsClient.bulkCreate.mockImplementation(async (objects) => ({
        saved_objects: objects.map(({ id, type, attributes: attrs, references }) => ({
          id: id ?? '',
          type,
          attributes: attrs,
          references: references ?? [],
        })),
      }));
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

    it('writes at most 1,000 objects per request and waits for the refresh after the last', async () => {
      const result = await service.bulkCreate({
        caseId: CASE_ID,
        owner: 'securitySolution',
        observables: twoChunks,
        user,
      });

      const { calls } = unsecuredSavedObjectsClient.bulkCreate.mock;
      expect(calls).toHaveLength(2);
      expect(calls[0][0]).toHaveLength(1_000);
      expect(calls[0][1]).toEqual({ refresh: false });
      expect(calls[1][0]).toHaveLength(1);
      expect(calls[1][1]).toEqual({ refresh: 'wait_for' });
      expect(result.map(({ id }) => id)).toEqual(twoChunks.map(({ id }) => id));
    });

    it('writes the next chunk after a chunk with 409s and waits for the refresh after the last', async () => {
      unsecuredSavedObjectsClient.bulkCreate.mockResolvedValueOnce(
        bulkResponse([errorResult('observable-0', 409, 'Saved object conflict')])
      );

      const result = await service.bulkCreate({
        caseId: CASE_ID,
        owner: 'securitySolution',
        observables: twoChunks,
        user,
      });

      const { calls } = unsecuredSavedObjectsClient.bulkCreate.mock;
      expect(calls).toHaveLength(2);
      expect(calls[0][1]).toEqual({ refresh: false });
      expect(calls[1][1]).toEqual({ refresh: 'wait_for' });
      expect(result).toHaveLength(1_001);
    });

    it('does not write the next chunk after a chunk fails with anything but a 409', async () => {
      unsecuredSavedObjectsClient.bulkCreate.mockResolvedValueOnce(
        bulkResponse([errorResult('observable-0', 400, 'mapper_parsing_exception')])
      );

      await expect(
        service.bulkCreate({
          caseId: CASE_ID,
          owner: 'securitySolution',
          observables: twoChunks,
          user,
        })
      ).rejects.toThrow('Failed to create 1 observables: observable-0: mapper_parsing_exception');
      expect(unsecuredSavedObjectsClient.bulkCreate).toHaveBeenCalledTimes(1);
    });

    it('counts an id an earlier attempt already created (409) as created', async () => {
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
    });

    /**
     * FAILURE SCENARIO: Observable objects fail to index
     * Symptom: The request that adds observables fails with a 500
     * Log signature: `Failed to bulk create 2 observables on case case-1: Error: Failed to create 1 observables`
     * Trigger: Elasticsearch rejects one object of the bulk create (anything but a 409)
     * Recovery: The caller retries with the same ids; objects already created count as created
     */
    it('throws and logs an error when an object fails with anything but a 409', async () => {
      unsecuredSavedObjectsClient.bulkCreate.mockResolvedValueOnce(
        bulkResponse([
          savedObject('observable-1'),
          errorResult('observable-2', 400, 'mapper_parsing_exception'),
        ])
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
      expect(Boom.isBoom(meta?.error)).toBe(true);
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

  describe('deleteForCases', () => {
    const ids = (count: number, prefix = 'observable') =>
      Array.from({ length: count }, (_, index) => `${prefix}-${index}`);

    let findIdsForCases: jest.SpiedFunction<ObservableGetter['findIdsForCases']>;

    beforeEach(() => {
      findIdsForCases = jest.spyOn(service.getter, 'findIdsForCases');
      unsecuredSavedObjectsClient.bulkDelete.mockImplementation(async (objects) => ({
        statuses: objects.map(({ id, type }) => ({ id, type, success: true })),
      }));
    });

    it('deletes a page of 1,000 at a time until a page comes back short', async () => {
      findIdsForCases
        .mockResolvedValueOnce(ids(1_000, 'first'))
        .mockResolvedValueOnce(ids(3, 'second'));

      await expect(service.deleteForCases(['case-1', 'case-2'])).resolves.toBe(1_003);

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
    });

    it('does not call bulk delete when the cases have no objects', async () => {
      findIdsForCases.mockResolvedValueOnce([]);

      await expect(service.deleteForCases([CASE_ID])).resolves.toBe(0);
      expect(unsecuredSavedObjectsClient.bulkDelete).not.toHaveBeenCalled();
    });

    it('stops after a full page that deleted nothing, which the next find would return again', async () => {
      findIdsForCases.mockResolvedValue(ids(1_000));
      unsecuredSavedObjectsClient.bulkDelete.mockImplementation(async (objects) => ({
        statuses: objects.map(({ id }) => ({
          ...errorResult(id, 404, 'Not found'),
          success: false,
        })),
      }));

      await expect(service.deleteForCases([CASE_ID])).resolves.toBe(0);
      expect(findIdsForCases).toHaveBeenCalledTimes(1);
    });

    /**
     * FAILURE SCENARIO: A page of a cascade delete fails
     * Symptom: Some observables of deleted cases stay in `.kibana_alerting_cases`
     * Log signature: `Failed to delete 1 observables: Error: Failed to delete 1 observables: observable-0: es down`
     * Trigger: The bulk delete reports a per-object failure other than 404
     * Recovery: The background task retries; a request without Task Manager leaves them
     */
    it('rejects when an object fails to delete for a reason other than not found', async () => {
      findIdsForCases.mockResolvedValueOnce(ids(1));
      unsecuredSavedObjectsClient.bulkDelete.mockResolvedValueOnce({
        statuses: [{ ...errorResult('observable-0', 500, 'es down'), success: false }],
      });

      await expect(service.deleteForCases([CASE_ID])).rejects.toThrow(
        'Failed to delete 1 observables: observable-0: es down'
      );
    });

    it('stops before the next page once the signal aborts', async () => {
      const controller = new AbortController();
      findIdsForCases.mockResolvedValue(ids(1_000));
      unsecuredSavedObjectsClient.bulkDelete.mockImplementationOnce(async (objects) => {
        controller.abort();
        return { statuses: objects.map(({ id, type }) => ({ id, type, success: true })) };
      });

      await expect(
        service.deleteForCases([CASE_ID], { signal: controller.signal })
      ).rejects.toMatchObject({ name: 'AbortError' });
      expect(findIdsForCases).toHaveBeenCalledTimes(1);
    });
  });

  describe('deleteForDeletedCases', () => {
    const scheduleDeleteForCases = jest.fn();
    let countForCases: jest.SpiedFunction<ObservableGetter['countForCases']>;
    let deleteForCases: jest.SpiedFunction<ObservableService['deleteForCases']>;

    const createService = (withScheduler: boolean) => {
      const created = new ObservableService({
        log,
        unsecuredSavedObjectsClient,
        savedObjectsSerializer,
        namespace: NAMESPACE,
        ...(withScheduler && { scheduleDeleteForCases }),
      });
      countForCases = jest.spyOn(created.getter, 'countForCases').mockResolvedValue(2_500);
      deleteForCases = jest.spyOn(created, 'deleteForCases').mockResolvedValue(2_500);
      return created;
    };

    beforeEach(() => {
      scheduleDeleteForCases.mockResolvedValue(undefined);
    });

    it('does nothing more when the cases have no objects', async () => {
      const withScheduler = createService(true);
      countForCases.mockResolvedValueOnce(0);

      await withScheduler.deleteForDeletedCases(['case-1', 'case-2']);

      expect(countForCases).toHaveBeenCalledWith(['case-1', 'case-2']);
      expect(scheduleDeleteForCases).not.toHaveBeenCalled();
      expect(deleteForCases).not.toHaveBeenCalled();
      expect(log.debug).toHaveBeenCalledWith(
        'No observables to delete for deleted cases [case-1, case-2]'
      );
    });

    it("schedules the deletion in the cases' space and does not delete anything itself", async () => {
      const withScheduler = createService(true);

      await withScheduler.deleteForDeletedCases(['case-1', 'case-2']);

      expect(scheduleDeleteForCases).toHaveBeenCalledWith({
        caseIds: ['case-1', 'case-2'],
        namespace: NAMESPACE,
      });
      expect(deleteForCases).not.toHaveBeenCalled();
      expect(log.debug).toHaveBeenCalledWith(
        'Scheduled the deletion of 2500 observables of deleted cases [case-1, case-2]'
      );
    });

    it('deletes the objects before it returns without Task Manager', async () => {
      const withoutScheduler = createService(false);

      await withoutScheduler.deleteForDeletedCases([CASE_ID]);

      expect(deleteForCases).toHaveBeenCalledWith([CASE_ID]);
      expect(log.debug).toHaveBeenCalledWith(
        'Task Manager is not available, deleting 2500 observables of [case-1] now'
      );
      expect(log.debug).toHaveBeenCalledWith('Deleted 2500 observables of deleted cases [case-1]');
      expect(log.warn).not.toHaveBeenCalled();
      expect(log.error).not.toHaveBeenCalled();
    });

    /**
     * FAILURE SCENARIO: Task Manager rejects the delete task
     * Symptom: The case delete request takes longer, because it deletes the observables itself
     * Log signature: `Failed to schedule the deletion of 2500 observables of deleted cases [case-1], deleting them now: Error: task store unavailable`
     * Trigger: Task Manager cannot write the task document
     * Recovery: None needed; the request deletes the observables
     */
    it('warns and deletes the objects before it returns when scheduling fails', async () => {
      const withScheduler = createService(true);
      const error = new Error('task store unavailable');
      scheduleDeleteForCases.mockRejectedValueOnce(error);

      await withScheduler.deleteForDeletedCases([CASE_ID]);

      expect(log.warn).toHaveBeenCalledWith(
        'Failed to schedule the deletion of 2500 observables of deleted cases [case-1], deleting them now: Error: task store unavailable',
        { error }
      );
      expect(deleteForCases).toHaveBeenCalledWith([CASE_ID]);
      expect(log.error).not.toHaveBeenCalled();
    });

    /**
     * FAILURE SCENARIO: Observables of deleted cases cannot be deleted
     * Symptom: The case delete succeeds, but its observables stay in `.kibana_alerting_cases`
     * Log signature: `Failed to delete the observables of deleted cases [case-1], so they stay in the index: Error: es down`
     * Trigger: Elasticsearch fails the count, or a page of the delete without Task Manager
     * Recovery: None yet; the orphaned objects are invisible, because their case is gone
     */
    it.each([
      ['the count', () => countForCases],
      ['the delete', () => deleteForCases],
    ])('logs an error and resolves when %s fails', async (_step, getFailingStep) => {
      const withoutScheduler = createService(false);
      const error = new Error('es down');
      getFailingStep().mockRejectedValueOnce(error);

      await expect(withoutScheduler.deleteForDeletedCases([CASE_ID])).resolves.toBeUndefined();

      expect(log.error).toHaveBeenCalledWith(
        'Failed to delete the observables of deleted cases [case-1], so they stay in the index: Error: es down',
        { error }
      );
    });
  });
});
