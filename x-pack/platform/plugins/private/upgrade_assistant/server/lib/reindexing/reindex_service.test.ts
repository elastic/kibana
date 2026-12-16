/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

jest.mock('../es_indices_state_check', () => ({ esIndicesStateCheck: jest.fn() }));
import { BehaviorSubject } from 'rxjs';
import { TransportResult } from '@elastic/elasticsearch';
import {
  DeleteResponse,
  IndicesStatsResponse,
  TasksGetResponse,
  TasksTaskInfo,
} from '@elastic/elasticsearch/lib/api/types';
import { Logger } from '@kbn/core/server';
import { elasticsearchServiceMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type { ScopedClusterClientMock } from '@kbn/core-elasticsearch-client-server-mocks';

import {
  ReindexOperation,
  ReindexSavedObject,
  ReindexStatus,
  ReindexStep,
} from '../../../common/types';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import { LicensingPluginSetup } from '@kbn/licensing-plugin/server';

import { getMockVersionInfo } from '../__fixtures__/version';
import { esIndicesStateCheck } from '../es_indices_state_check';
import { versionService } from '../version';

import { ReindexService, reindexServiceFactory } from './reindex_service';

const asApiResponse = <T>(body: T): TransportResult<T> =>
  ({
    body,
  }) as TransportResult<T>;

const { currentMajor, prevMajor } = getMockVersionInfo();

const createMockIndicesStatsResponse = (
  indexName: string,
  {
    docsCount,
    storeSizeBytes,
    failedShards = 0,
  }: { docsCount: number; storeSizeBytes: number; failedShards?: number }
): IndicesStatsResponse => {
  const indexStats = {
    primaries: {
      docs: { count: docsCount, total_size_in_bytes: storeSizeBytes },
      store: { size_in_bytes: storeSizeBytes, reserved_in_bytes: 0 },
    },
  };

  return {
    _shards: {
      total: 1,
      successful: failedShards === 0 ? 1 : 0,
      failed: failedShards,
    },
    _all: indexStats,
    indices: {
      [indexName]: indexStats,
    },
  };
};

describe('reindexService', () => {
  let actions: jest.Mocked<any>;
  let clusterClient: ScopedClusterClientMock;
  let log: Logger;
  let service: ReindexService;
  let licensingPluginSetup: LicensingPluginSetup;

  const updateMockImpl = (reindexOp: ReindexSavedObject, attrs: Partial<ReindexOperation> = {}) =>
    Promise.resolve({
      ...reindexOp,
      attributes: { ...reindexOp.attributes, ...attrs },
    } as ReindexSavedObject);

  const unimplemented = (name: string) => () =>
    Promise.reject(`Mock function ${name} was not implemented!`);

  beforeEach(() => {
    (esIndicesStateCheck as jest.Mock).mockResolvedValue({});
    actions = {
      createReindexOp: jest.fn(unimplemented('createReindexOp')),
      deleteReindexOp: jest.fn(unimplemented('deleteReindexOp')),
      updateReindexOp: jest.fn(updateMockImpl),
      runWhileLocked: jest.fn((reindexOp: any, func: any) => func(reindexOp)),
      findReindexOperations: jest.fn(unimplemented('findReindexOperations')),
      findAllByStatus: jest.fn(unimplemented('findAllInProgressOperations')),
      getFlatSettings: jest.fn(unimplemented('getFlatSettings')),
      cleanupChanges: jest.fn(),
    };
    clusterClient = elasticsearchServiceMock.createScopedClusterClient();
    log = loggingSystemMock.create().get();
    licensingPluginSetup = licensingMock.createSetup();
    licensingPluginSetup.license$ = new BehaviorSubject(
      licensingMock.createLicense({
        features: { security: { isAvailable: true, isEnabled: true } },
      })
    );

    service = reindexServiceFactory(
      clusterClient.asCurrentUser,
      actions,
      log,
      licensingPluginSetup
    );

    versionService.setup('8.0.0');
  });

  describe('hasRequiredPrivileges', () => {
    it('returns true if security is disabled', async () => {
      licensingPluginSetup.license$ = new BehaviorSubject(
        licensingMock.createLicense({
          features: { security: { isAvailable: true, isEnabled: false } },
        })
      );
      const hasRequired = await service.hasRequiredPrivileges('anIndex');
      expect(hasRequired).toBe(true);
    });

    it('calls security API with basic requirements', async () => {
      clusterClient.asCurrentUser.security.hasPrivileges.mockResponse(
        // @ts-expect-error not full interface
        { has_all_requested: true }
      );

      const hasRequired = await service.hasRequiredPrivileges('anIndex');
      expect(hasRequired).toBe(true);
      expect(clusterClient.asCurrentUser.security.hasPrivileges).toHaveBeenCalledWith({
        body: {
          cluster: ['manage'],
          index: [
            {
              names: ['anIndex', `reindexed-v${currentMajor}-anIndex`],
              allow_restricted_indices: true,
              privileges: ['all'],
            },
          ],
        },
      });
    });

    it('includes checking for permissions on the baseName which could be an alias', async () => {
      clusterClient.asCurrentUser.security.hasPrivileges.mockResponse(
        // @ts-expect-error not full interface
        { has_all_requested: true }
      );

      const hasRequired = await service.hasRequiredPrivileges(`reindexed-v${prevMajor}-anIndex`);
      expect(hasRequired).toBe(true);
      expect(clusterClient.asCurrentUser.security.hasPrivileges).toHaveBeenCalledWith({
        body: {
          cluster: ['manage'],
          index: [
            {
              names: [
                `reindexed-v${prevMajor}-anIndex`,
                `reindexed-v${currentMajor}-anIndex`,
                'anIndex',
              ],
              allow_restricted_indices: true,
              privileges: ['all'],
            },
          ],
        },
      });
    });
  });

  describe('detectReindexWarnings', () => {
    it('fetches reindex warnings from flat settings', async () => {
      const indexName = 'myIndex';
      actions.getFlatSettings.mockResolvedValueOnce({
        settings: {
          'index.provided_name': indexName,
        },
        mappings: {
          _doc: { properties: { https: { type: 'boolean' } } },
        },
      });

      const reindexWarnings = await service.detectReindexWarnings(indexName);
      expect(reindexWarnings).toEqual([
        {
          flow: 'readonly',
          warningType: 'makeIndexReadonly',
        },
        {
          flow: 'reindex',
          warningType: 'replaceIndexWithAlias',
        },
      ]);
    });

    it('returns null if index does not exist', async () => {
      actions.getFlatSettings.mockResolvedValueOnce(null);
      const reindexWarnings = await service.detectReindexWarnings('myIndex');
      expect(reindexWarnings).toBeUndefined();
    });
  });

  describe('createReindexOperation', () => {
    it('creates new reindex operation', async () => {
      clusterClient.asCurrentUser.indices.exists.mockResponse(true);
      actions.findReindexOperations.mockResolvedValueOnce({ total: 0 });
      actions.createReindexOp.mockResolvedValueOnce();

      await service.createReindexOperation('myIndex');

      expect(actions.createReindexOp).toHaveBeenCalledWith('myIndex', undefined);
    });

    it('fails if index does not exist', async () => {
      clusterClient.asCurrentUser.indices.exists.mockResponse(false);
      await expect(service.createReindexOperation('myIndex')).rejects.toThrow();
      expect(actions.createReindexOp).not.toHaveBeenCalled();
    });

    it('deletes existing operation if it failed', async () => {
      clusterClient.asCurrentUser.indices.exists.mockResponse(true);
      actions.findReindexOperations.mockResolvedValueOnce({
        saved_objects: [{ id: 1, attributes: { status: ReindexStatus.failed } }],
        total: 1,
      });
      actions.deleteReindexOp.mockResolvedValueOnce();
      actions.createReindexOp.mockResolvedValueOnce();

      await service.createReindexOperation('myIndex');
      expect(actions.deleteReindexOp).toHaveBeenCalledWith({
        id: 1,
        attributes: { status: ReindexStatus.failed },
      });
    });

    it('deletes existing operation if it was cancelled', async () => {
      clusterClient.asCurrentUser.indices.exists.mockResponse(true);
      actions.findReindexOperations.mockResolvedValueOnce({
        saved_objects: [{ id: 1, attributes: { status: ReindexStatus.cancelled } }],
        total: 1,
      });
      actions.deleteReindexOp.mockResolvedValueOnce();
      actions.createReindexOp.mockResolvedValueOnce();

      await service.createReindexOperation('myIndex');
      expect(actions.deleteReindexOp).toHaveBeenCalledWith({
        id: 1,
        attributes: { status: ReindexStatus.cancelled },
      });
    });

    it('fails if existing operation did not fail', async () => {
      clusterClient.asCurrentUser.indices.exists.mockResponse(true);
      actions.findReindexOperations.mockResolvedValueOnce({
        saved_objects: [{ id: 1, attributes: { status: ReindexStatus.inProgress } }],
        total: 1,
      });

      await expect(service.createReindexOperation('myIndex')).rejects.toThrow();
      expect(actions.deleteReindexOp).not.toHaveBeenCalled();
      expect(actions.createReindexOp).not.toHaveBeenCalled();
    });
  });

  describe('findReindexOperation', () => {
    it('returns the only result', async () => {
      actions.findReindexOperations.mockResolvedValue({ total: 1, saved_objects: ['fake object'] });
      await expect(service.findReindexOperation('myIndex')).resolves.toEqual('fake object');
    });

    it('returns null if there are no results', async () => {
      actions.findReindexOperations.mockResolvedValue({ total: 0 });
      await expect(service.findReindexOperation('myIndex')).resolves.toBeNull();
    });

    it('fails if there is more than 1 result', async () => {
      actions.findReindexOperations.mockResolvedValue({ total: 2 });
      await expect(service.findReindexOperation('myIndex')).rejects.toThrow();
    });
  });

  describe('processNextStep', () => {
    describe('locking', () => {
      // These tests depend on an implementation detail that if no status is set, the state machine
      // is not activated, just the locking mechanism.

      it('runs with runWhileLocked', async () => {
        const reindexOp = { id: '1', attributes: { locked: null } } as ReindexSavedObject;
        await service.processNextStep(reindexOp);

        expect(actions.runWhileLocked).toHaveBeenCalled();
      });
    });
  });

  describe('pauseReindexOperation', () => {
    it('runs with runWhileLocked', async () => {
      const findSpy = jest.spyOn(service, 'findReindexOperation').mockResolvedValueOnce({
        id: '2',
        attributes: { indexName: 'myIndex', status: ReindexStatus.inProgress },
      } as any);

      await service.pauseReindexOperation('myIndex');

      expect(actions.runWhileLocked).toHaveBeenCalled();
      findSpy.mockRestore();
    });

    it('sets the status to paused', async () => {
      const reindexOp = {
        id: '2',
        attributes: { indexName: 'myIndex', status: ReindexStatus.inProgress },
      } as ReindexSavedObject;
      const findSpy = jest.spyOn(service, 'findReindexOperation').mockResolvedValueOnce(reindexOp);

      await expect(service.pauseReindexOperation('myIndex')).resolves.toEqual({
        id: '2',
        attributes: { indexName: 'myIndex', status: ReindexStatus.paused },
      });

      expect(findSpy).toHaveBeenCalledWith('myIndex');
      expect(actions.updateReindexOp).toHaveBeenCalledWith(reindexOp, {
        status: ReindexStatus.paused,
      });
      findSpy.mockRestore();
    });

    it('throws if reindexOp is not inProgress', async () => {
      const reindexOp = {
        id: '2',
        attributes: { indexName: 'myIndex', status: ReindexStatus.failed },
      } as ReindexSavedObject;
      const findSpy = jest.spyOn(service, 'findReindexOperation').mockResolvedValueOnce(reindexOp);

      await expect(service.pauseReindexOperation('myIndex')).rejects.toThrow();
      expect(actions.updateReindexOp).not.toHaveBeenCalled();
      findSpy.mockRestore();
    });

    it('throws if reindex operation does not exist', async () => {
      const findSpy = jest.spyOn(service, 'findReindexOperation').mockResolvedValueOnce(null);
      await expect(service.pauseReindexOperation('myIndex')).rejects.toThrow();
      expect(actions.updateReindexOp).not.toHaveBeenCalled();
      findSpy.mockRestore();
    });
  });

  describe('resumeReindexOperation', () => {
    it('runs with runWhileLocked', async () => {
      const findSpy = jest.spyOn(service, 'findReindexOperation').mockResolvedValueOnce({
        id: '2',
        attributes: { indexName: 'myIndex', status: ReindexStatus.paused },
      } as any);

      await service.resumeReindexOperation('myIndex');

      expect(actions.runWhileLocked).toHaveBeenCalled();
      findSpy.mockRestore();
    });

    it('sets the status to inProgress', async () => {
      const reindexOp = {
        id: '2',
        attributes: { indexName: 'myIndex', status: ReindexStatus.paused },
      } as ReindexSavedObject;
      const findSpy = jest.spyOn(service, 'findReindexOperation').mockResolvedValueOnce(reindexOp);

      await expect(service.resumeReindexOperation('myIndex')).resolves.toEqual({
        id: '2',
        attributes: { indexName: 'myIndex', status: ReindexStatus.inProgress },
      });

      expect(findSpy).toHaveBeenCalledWith('myIndex');
      expect(actions.updateReindexOp).toHaveBeenCalledWith(reindexOp, {
        status: ReindexStatus.inProgress,
      });
      findSpy.mockRestore();
    });

    it('throws if reindexOp is not inProgress', async () => {
      const reindexOp = {
        id: '2',
        attributes: { indexName: 'myIndex', status: ReindexStatus.failed },
      } as ReindexSavedObject;
      const findSpy = jest.spyOn(service, 'findReindexOperation').mockResolvedValueOnce(reindexOp);

      await expect(service.resumeReindexOperation('myIndex')).rejects.toThrow();
      expect(actions.updateReindexOp).not.toHaveBeenCalled();
      findSpy.mockRestore();
    });

    it('throws if reindex operation does not exist', async () => {
      const findSpy = jest.spyOn(service, 'findReindexOperation').mockResolvedValueOnce(null);
      await expect(service.resumeReindexOperation('myIndex')).rejects.toThrow();
      expect(actions.updateReindexOp).not.toHaveBeenCalled();
      findSpy.mockRestore();
    });
  });

  describe('cancelReindexing', () => {
    it('cancels the reindex task', async () => {
      const findSpy = jest.spyOn(service, 'findReindexOperation').mockResolvedValueOnce({
        id: '2',
        attributes: {
          indexName: 'myIndex',
          status: ReindexStatus.inProgress,
          lastCompletedStep: ReindexStep.reindexStarted,
          reindexTaskId: '999333',
        },
      } as any);

      // @ts-expect-error not full interface
      clusterClient.asCurrentUser.tasks.cancel.mockResponse(true);

      await service.cancelReindexing('myIndex');
      expect(clusterClient.asCurrentUser.tasks.cancel).toHaveBeenCalledWith({ task_id: '999333' });
      findSpy.mockRestore();
    });

    it('throws if reindexOp status is not inProgress', async () => {
      const reindexOp = {
        id: '2',
        attributes: { indexName: 'myIndex', status: ReindexStatus.failed, reindexTaskId: '999333' },
      } as ReindexSavedObject;
      const findSpy = jest.spyOn(service, 'findReindexOperation').mockResolvedValueOnce(reindexOp);

      await expect(service.cancelReindexing('myIndex')).rejects.toThrow();
      expect(clusterClient.asCurrentUser.tasks.cancel).not.toHaveBeenCalledWith(
        asApiResponse({
          taskId: '999333',
        })
      );
      findSpy.mockRestore();
    });

    it('throws if reindexOp lastCompletedStep is not reindexStarted', async () => {
      const reindexOp = {
        id: '2',
        attributes: {
          indexName: 'myIndex',
          status: ReindexStatus.inProgress,
          lastCompletedStep: ReindexStep.reindexCompleted,
          reindexTaskId: '999333',
        },
      } as ReindexSavedObject;
      const findSpy = jest.spyOn(service, 'findReindexOperation').mockResolvedValueOnce(reindexOp);

      await expect(service.cancelReindexing('myIndex')).rejects.toThrow();
      expect(clusterClient.asCurrentUser.tasks.cancel).not.toHaveBeenCalledWith(
        asApiResponse({
          taskId: '999333',
        })
      );
      findSpy.mockRestore();
    });

    it('throws if reindex operation does not exist', async () => {
      const findSpy = jest.spyOn(service, 'findReindexOperation').mockResolvedValueOnce(null);
      await expect(service.cancelReindexing('myIndex')).rejects.toThrow();
      findSpy.mockRestore();
    });
  });

  describe('state machine, lastCompletedStep ===', () => {
    const defaultAttributes = {
      indexName: 'myIndex',
      newIndexName: 'myIndex-reindex-0',
      status: ReindexStatus.inProgress,
    };
    const settingsMappings = {
      settings: { 'index.number_of_replicas': 7, 'index.blocks.write': true },
      mappings: { _doc: { properties: { timestampl: { type: 'date' } } } },
    };

    describe('readonly', () => {
      const reindexOp = {
        id: '1',
        attributes: { ...defaultAttributes, lastCompletedStep: ReindexStep.readonly },
      } as ReindexSavedObject;

      beforeEach(() => {
        clusterClient.asCurrentUser.ilm.explainLifecycle.mockResponse({
          indices: { myIndex: { index: 'myIndex', managed: false } },
        });
      });

      // The more intricate details of how the settings are chosen are test separately.
      it('creates new index with settings and mappings and updates lastCompletedStep', async () => {
        actions.getFlatSettings.mockResolvedValueOnce(settingsMappings);
        clusterClient.asCurrentUser.transport.request.mockResolvedValueOnce({ acknowledged: true });
        const updatedOp = await service.processNextStep(reindexOp);
        expect(updatedOp.attributes.lastCompletedStep).toEqual(ReindexStep.newIndexCreated);
        expect(clusterClient.asCurrentUser.transport.request).toHaveBeenCalledWith({
          method: 'POST',
          path: `_create_from/myIndex/myIndex-reindex-0`,
          body: {
            settings_override: {
              'index.number_of_replicas': 0,
              'index.refresh_interval': -1,
            },
          },
        });
      });

      it('preserves the ILM lifecycle date of the source index and pauses ILM on the new index', async () => {
        actions.getFlatSettings.mockResolvedValueOnce(settingsMappings);
        clusterClient.asCurrentUser.ilm.explainLifecycle.mockResponse({
          indices: {
            myIndex: {
              index: 'myIndex',
              managed: true,
              lifecycle_date_millis: 1700000000000,
              skip: false,
            },
          },
        });
        clusterClient.asCurrentUser.transport.request.mockResolvedValueOnce({ acknowledged: true });
        await service.processNextStep(reindexOp);
        expect(clusterClient.asCurrentUser.ilm.explainLifecycle).toHaveBeenCalledWith({
          index: 'myIndex',
        });
        expect(clusterClient.asCurrentUser.transport.request).toHaveBeenCalledWith({
          method: 'POST',
          path: `_create_from/myIndex/myIndex-reindex-0`,
          body: {
            settings_override: {
              'index.number_of_replicas': 0,
              'index.refresh_interval': -1,
              'index.lifecycle.origination_date': 1700000000000,
              'index.lifecycle.skip': true,
            },
          },
        });
      });

      it('pauses ILM on the new index when the source is managed but has no lifecycle date yet', async () => {
        actions.getFlatSettings.mockResolvedValueOnce(settingsMappings);
        clusterClient.asCurrentUser.ilm.explainLifecycle.mockResponse({
          indices: { myIndex: { index: 'myIndex', managed: true, skip: false } },
        });
        clusterClient.asCurrentUser.transport.request.mockResolvedValueOnce({ acknowledged: true });
        await service.processNextStep(reindexOp);
        expect(clusterClient.asCurrentUser.transport.request).toHaveBeenCalledWith({
          method: 'POST',
          path: `_create_from/myIndex/myIndex-reindex-0`,
          body: {
            settings_override: {
              'index.number_of_replicas': 0,
              'index.refresh_interval': -1,
              'index.lifecycle.skip': true,
            },
          },
        });
      });

      const rolloverPhase = { actions: { rollover: { max_docs: 2 } } };
      const deletePhase = { actions: { delete: {} } };
      it.each([
        ['pending rollover', rolloverPhase, undefined, {}, false],
        [
          'already rolled over',
          rolloverPhase,
          undefined,
          { 'index.lifecycle.indexing_complete': 'true' },
          true,
        ],
        ['with a rollover alias but no rollover action', deletePhase, undefined, {}, true],
        ['not yet in a phase, whose policy rolls over', undefined, rolloverPhase, {}, false],
        ['not yet in a phase, whose policy does not roll over', undefined, deletePhase, {}, true],
        ['not yet in a phase, whose policy is missing', undefined, undefined, {}, true],
      ])(
        'handles the ILM lifecycle date of an index %s',
        async (_, phaseDefinition, policyHotPhase, extraSettings, preservesLifecycleDate) => {
          actions.getFlatSettings.mockResolvedValueOnce({
            ...settingsMappings,
            settings: {
              ...settingsMappings.settings,
              'index.lifecycle.rollover_alias': 'myAlias',
              ...extraSettings,
            },
          });
          clusterClient.asCurrentUser.ilm.explainLifecycle.mockResponse({
            indices: {
              myIndex: {
                index: 'myIndex',
                managed: true,
                policy: 'myPolicy',
                lifecycle_date_millis: 1700000000000,
                skip: false,
                phase_execution: {
                  policy: 'myPolicy',
                  version: 1,
                  modified_date_in_millis: 1700000000000,
                  phase_definition: phaseDefinition,
                },
              },
            },
          });
          clusterClient.asCurrentUser.ilm.getLifecycle.mockResponse(
            policyHotPhase
              ? {
                  myPolicy: {
                    version: 1,
                    modified_date: '2023-11-14T22:13:20.000Z',
                    policy: { phases: { hot: policyHotPhase } },
                  },
                }
              : {}
          );
          clusterClient.asCurrentUser.transport.request.mockResolvedValueOnce({
            acknowledged: true,
          });
          await service.processNextStep(reindexOp);
          expect(clusterClient.asCurrentUser.transport.request).toHaveBeenCalledWith({
            method: 'POST',
            path: `_create_from/myIndex/myIndex-reindex-0`,
            body: {
              settings_override: {
                'index.number_of_replicas': 0,
                'index.refresh_interval': -1,
                ...(preservesLifecycleDate && {
                  'index.lifecycle.origination_date': 1700000000000,
                }),
                'index.lifecycle.skip': true,
              },
            },
          });
          // The policy is only looked up when ILM has not cached a phase yet
          expect(clusterClient.asCurrentUser.ilm.getLifecycle).toHaveBeenCalledTimes(
            phaseDefinition ? 0 : 1
          );
        }
      );

      it('fails if create index is not acknowledged', async () => {
        clusterClient.asCurrentUser.indices.get.mockResponseOnce(
          // @ts-expect-error not full interface
          { myIndex: settingsMappings }
        );

        clusterClient.asCurrentUser.indices.create.mockResponseOnce(
          // @ts-expect-error not full interface
          { acknowledged: false }
        );
        const updatedOp = await service.processNextStep(reindexOp);
        expect(updatedOp.attributes.lastCompletedStep).toEqual(ReindexStep.readonly);
        expect(updatedOp.attributes.status).toEqual(ReindexStatus.failed);
        expect(updatedOp.attributes.errorMessage).not.toBeNull();
        expect(log.error).toHaveBeenCalledWith(expect.any(String));
      });

      it('fails if create index fails', async () => {
        clusterClient.asCurrentUser.indices.get.mockResponseOnce(
          // @ts-expect-error not full interface
          { myIndex: settingsMappings }
        );

        clusterClient.asCurrentUser.indices.create.mockRejectedValueOnce(new Error(`blah!`));

        clusterClient.asCurrentUser.indices.putSettings.mockResponseOnce({ acknowledged: true });

        const updatedOp = await service.processNextStep(reindexOp);
        expect(updatedOp.attributes.lastCompletedStep).toEqual(ReindexStep.readonly);
        expect(updatedOp.attributes.status).toEqual(ReindexStatus.failed);
        expect(updatedOp.attributes.errorMessage).not.toBeNull();
        expect(log.error).toHaveBeenCalledWith(expect.any(String));

        // Original index should have been set back to allow reads.
        expect(clusterClient.asCurrentUser.indices.putSettings).toHaveBeenCalledWith({
          index: 'myIndex',
          settings: { blocks: { write: false } },
        });
      });
    });

    describe('newIndexCreated', () => {
      const reindexOp = {
        id: '1',
        attributes: {
          ...defaultAttributes,
          lastCompletedStep: ReindexStep.newIndexCreated,
        },
      } as ReindexSavedObject;

      beforeEach(() => {
        actions.getFlatSettings.mockResolvedValueOnce({
          settings: {},
          mappings: {},
        });
      });

      it('starts reindex, saves taskId, and updates lastCompletedStep', async () => {
        clusterClient.asCurrentUser.reindex.mockResponseOnce({ task: 'xyz' });
        const updatedOp = await service.processNextStep(reindexOp);
        expect(updatedOp.attributes.lastCompletedStep).toEqual(ReindexStep.reindexStarted);
        expect(updatedOp.attributes.reindexTaskId).toEqual('xyz');
        expect(updatedOp.attributes.reindexTaskPercComplete).toEqual(0);
        expect(clusterClient.asCurrentUser.reindex).toHaveBeenLastCalledWith({
          refresh: true,
          wait_for_completion: false,
          source: { index: 'myIndex' },
          dest: { index: 'myIndex-reindex-0' },
          slices: 'auto',
        });
      });

      it('fails if starting reindex fails', async () => {
        clusterClient.asCurrentUser.reindex.mockRejectedValueOnce(new Error('blah!'));
        const updatedOp = await service.processNextStep(reindexOp);
        expect(updatedOp.attributes.lastCompletedStep).toEqual(ReindexStep.newIndexCreated);
        expect(updatedOp.attributes.status).toEqual(ReindexStatus.failed);
        expect(updatedOp.attributes.errorMessage).not.toBeNull();
        expect(log.error).toHaveBeenCalledWith(expect.any(String));
      });

      it('omits source.size for indices with small average document size', async () => {
        clusterClient.asCurrentUser.indices.stats.mockResponseOnce(
          createMockIndicesStatsResponse('myIndex', {
            docsCount: 10000,
            storeSizeBytes: 10 * 1024 * 1024, // 1 KiB avg
          })
        );
        clusterClient.asCurrentUser.reindex.mockResponseOnce({ task: 'xyz' });

        await service.processNextStep(reindexOp);

        expect(clusterClient.asCurrentUser.indices.stats).toHaveBeenCalledWith({
          index: 'myIndex',
          metric: ['docs', 'store'],
          level: 'indices',
          expand_wildcards: 'all',
        });
        expect(clusterClient.asCurrentUser.reindex).toHaveBeenLastCalledWith({
          refresh: true,
          wait_for_completion: false,
          source: { index: 'myIndex' },
          dest: { index: 'myIndex-reindex-0' },
          slices: 'auto',
        });
      });

      it('dynamically scales down source.size for medium-to-large documents', async () => {
        clusterClient.asCurrentUser.indices.stats.mockResponseOnce(
          createMockIndicesStatsResponse('myIndex', {
            docsCount: 100,
            storeSizeBytes: 200 * 1024 * 1024, // 2 MiB avg -> floor(10 / 2) = 5
          })
        );
        clusterClient.asCurrentUser.reindex.mockResponseOnce({ task: 'xyz' });

        await service.processNextStep(reindexOp);

        expect(clusterClient.asCurrentUser.reindex).toHaveBeenLastCalledWith({
          refresh: true,
          wait_for_completion: false,
          source: { index: 'myIndex', size: 5 },
          dest: { index: 'myIndex-reindex-0' },
          slices: 'auto',
        });
      });

      it('sets source.size to 1 for large-document .ml-state-* indices', async () => {
        const mlStateOp = {
          ...reindexOp,
          attributes: {
            ...reindexOp.attributes,
            indexName: '.ml-state-000001',
            newIndexName: '.reindexed-v9-ml-state-000001',
          },
        } as ReindexSavedObject;
        clusterClient.asCurrentUser.indices.stats.mockResponseOnce(
          createMockIndicesStatsResponse('.ml-state-000001', {
            docsCount: 485,
            storeSizeBytes: Math.round(2562.4 * 1024 * 1024), // ~5.28 MiB avg -> 1
          })
        );
        clusterClient.asCurrentUser.reindex.mockResponseOnce({ task: 'xyz' });

        await service.processNextStep(mlStateOp);

        expect(clusterClient.asCurrentUser.reindex).toHaveBeenLastCalledWith({
          refresh: true,
          wait_for_completion: false,
          source: { index: '.ml-state-000001', size: 1 },
          dest: { index: '.reindexed-v9-ml-state-000001' },
          slices: 'auto',
        });
      });

      it('clamps source.size to a minimum of 1 when average document size exceeds target batch size', async () => {
        clusterClient.asCurrentUser.indices.stats.mockResponseOnce(
          createMockIndicesStatsResponse('myIndex', {
            docsCount: 10,
            storeSizeBytes: 300 * 1024 * 1024, // 30 MiB avg -> clamped to 1
          })
        );
        clusterClient.asCurrentUser.reindex.mockResponseOnce({ task: 'xyz' });

        await service.processNextStep(reindexOp);

        expect(clusterClient.asCurrentUser.reindex).toHaveBeenLastCalledWith({
          refresh: true,
          wait_for_completion: false,
          source: { index: 'myIndex', size: 1 },
          dest: { index: 'myIndex-reindex-0' },
          slices: 'auto',
        });
      });

      describe.each(['.ml-state-000001', '.reindexed-v8-ml-state-000001'])(
        'fallback batch size for %s when stats are unavailable or incomplete',
        (mlIndexName) => {
          const mlOp = {
            ...reindexOp,
            attributes: {
              ...reindexOp.attributes,
              indexName: mlIndexName,
              newIndexName: `${mlIndexName}-reindexed`,
            },
          } as ReindexSavedObject;

          it('falls back to size 2 and logs debug when indices.stats throws', async () => {
            clusterClient.asCurrentUser.indices.stats.mockRejectedValueOnce(
              new Error('stats failed')
            );
            clusterClient.asCurrentUser.reindex.mockResponseOnce({ task: 'xyz' });

            await service.processNextStep(mlOp);

            expect(log.debug).toHaveBeenCalledWith(
              expect.stringContaining(`Failed to retrieve index stats for ${mlIndexName}`)
            );
            expect(clusterClient.asCurrentUser.reindex).toHaveBeenLastCalledWith({
              refresh: true,
              wait_for_completion: false,
              source: { index: mlIndexName, size: 2 },
              dest: { index: `${mlIndexName}-reindexed` },
              slices: 'auto',
            });
          });

          it.each([
            ['zero docs', { docsCount: 0, storeSizeBytes: 0 }],
            ['non-finite docs', { docsCount: Number.NaN, storeSizeBytes: 1024 }],
            ['non-finite store size', { docsCount: 10, storeSizeBytes: Number.POSITIVE_INFINITY }],
            ['partial shard failure', { docsCount: 10000, storeSizeBytes: 1024, failedShards: 1 }],
          ])('falls back to size 2 on %s', async (_label, statsOpts) => {
            clusterClient.asCurrentUser.indices.stats.mockResponseOnce(
              createMockIndicesStatsResponse(mlIndexName, statsOpts)
            );
            clusterClient.asCurrentUser.reindex.mockResponseOnce({ task: 'xyz' });

            await service.processNextStep(mlOp);

            expect(clusterClient.asCurrentUser.reindex).toHaveBeenLastCalledWith({
              refresh: true,
              wait_for_completion: false,
              source: { index: mlIndexName, size: 2 },
              dest: { index: `${mlIndexName}-reindexed` },
              slices: 'auto',
            });
          });
        }
      );

      it('omits source.size and logs debug for normal indices when indices.stats throws', async () => {
        clusterClient.asCurrentUser.indices.stats.mockRejectedValueOnce(new Error('stats failed'));
        clusterClient.asCurrentUser.reindex.mockResponseOnce({ task: 'xyz' });

        await service.processNextStep(reindexOp);

        expect(log.debug).toHaveBeenCalledWith(
          expect.stringContaining('Failed to retrieve index stats for myIndex')
        );
        expect(clusterClient.asCurrentUser.reindex).toHaveBeenLastCalledWith({
          refresh: true,
          wait_for_completion: false,
          source: { index: 'myIndex' },
          dest: { index: 'myIndex-reindex-0' },
          slices: 'auto',
        });
      });

      it.each([
        ['zero docs', { docsCount: 0, storeSizeBytes: 0 }],
        [
          'partial shard failure',
          { docsCount: 100, storeSizeBytes: 200 * 1024 * 1024, failedShards: 1 },
        ],
      ])('omits source.size for normal indices on %s', async (_label, statsOpts) => {
        clusterClient.asCurrentUser.indices.stats.mockResponseOnce(
          createMockIndicesStatsResponse('myIndex', statsOpts)
        );
        clusterClient.asCurrentUser.reindex.mockResponseOnce({ task: 'xyz' });

        await service.processNextStep(reindexOp);

        expect(clusterClient.asCurrentUser.reindex).toHaveBeenLastCalledWith({
          refresh: true,
          wait_for_completion: false,
          source: { index: 'myIndex' },
          dest: { index: 'myIndex-reindex-0' },
          slices: 'auto',
        });
      });

      it.each(['.ml-stateful', 'reindexed-v8-ml-state-000001'])(
        'does not apply .ml-state-* fallback to non-matching index name %s',
        async (nonMatchingIndexName) => {
          const nonMatchingOp = {
            ...reindexOp,
            attributes: {
              ...reindexOp.attributes,
              indexName: nonMatchingIndexName,
              newIndexName: `${nonMatchingIndexName}-reindexed`,
            },
          } as ReindexSavedObject;
          clusterClient.asCurrentUser.indices.stats.mockRejectedValueOnce(
            new Error('stats failed')
          );
          clusterClient.asCurrentUser.reindex.mockResponseOnce({ task: 'xyz' });

          await service.processNextStep(nonMatchingOp);

          expect(clusterClient.asCurrentUser.reindex).toHaveBeenLastCalledWith({
            refresh: true,
            wait_for_completion: false,
            source: { index: nonMatchingIndexName },
            dest: { index: `${nonMatchingIndexName}-reindexed` },
            slices: 'auto',
          });
        }
      );
    });

    describe('reindexStarted', () => {
      const reindexOp = {
        id: '1',
        attributes: {
          ...defaultAttributes,
          lastCompletedStep: ReindexStep.reindexStarted,
          reindexTaskId: 'xyz',
        },
      } as ReindexSavedObject;

      const createMockTaskResponse = (
        overrides: Partial<Omit<TasksGetResponse, 'task'>> & {
          task?: Partial<TasksTaskInfo>;
        } = {}
      ): TasksGetResponse => {
        const { task, ...rest } = overrides;
        return {
          completed: true,
          ...rest,
          task: {
            node: 'node-1',
            id: 1,
            type: 'transport',
            action: 'indices:data/write/reindex',
            start_time_in_millis: 0,
            running_time_in_nanos: 0,
            cancellable: true,
            headers: {},
            ...task,
          },
        };
      };

      const createMockDeleteResponse = (
        overrides: Partial<DeleteResponse> = {}
      ): DeleteResponse => ({
        _id: 'xyz',
        _index: '.tasks',
        _version: 1,
        result: 'deleted',
        _shards: { total: 1, successful: 1, failed: 0 },
        ...overrides,
      });

      const expectCleanupAndNoTaskDeletion = () => {
        expect(clusterClient.asCurrentUser.tasks.cancel).toHaveBeenCalledWith({
          task_id: 'xyz',
        });
        expect(clusterClient.asCurrentUser.indices.putSettings).toHaveBeenCalledWith({
          index: defaultAttributes.indexName,
          settings: { blocks: { write: false } },
        });
        expect(clusterClient.asCurrentUser.indices.delete).toHaveBeenCalledWith({
          index: defaultAttributes.newIndexName,
        });
        expect(clusterClient.asCurrentUser.delete).not.toHaveBeenCalled();
      };

      describe('reindex task is not complete', () => {
        it('updates reindexTaskPercComplete', async () => {
          clusterClient.asCurrentUser.tasks.get.mockResponseOnce(
            createMockTaskResponse({
              completed: false,
              task: { status: { created: 10, total: 100 } },
            })
          );

          const updatedOp = await service.processNextStep(reindexOp);
          expect(updatedOp.attributes.lastCompletedStep).toEqual(ReindexStep.reindexStarted);
          expect(updatedOp.attributes.reindexTaskPercComplete).toEqual(0.1); // 10 / 100 = 0.1
        });
      });

      describe('reindex task is complete', () => {
        it('deletes task, updates reindexTaskPercComplete, updates lastCompletedStep', async () => {
          clusterClient.asCurrentUser.tasks.get.mockResponseOnce(
            createMockTaskResponse({
              completed: true,
              task: { status: { created: 100, total: 100 } },
              response: { failures: [] },
            })
          );

          clusterClient.asCurrentUser.delete.mockResponseOnce(createMockDeleteResponse());

          const updatedOp = await service.processNextStep(reindexOp);
          expect(updatedOp.attributes.lastCompletedStep).toEqual(ReindexStep.reindexCompleted);
          expect(updatedOp.attributes.reindexTaskPercComplete).toEqual(1);
          expect(clusterClient.asCurrentUser.delete).toHaveBeenCalledWith({
            index: '.tasks',
            id: 'xyz',
          });
        });

        it('does not throw if task doc deletion returns a bad result', async () => {
          clusterClient.asCurrentUser.tasks.get.mockResponseOnce(
            createMockTaskResponse({
              completed: true,
              task: { status: { created: 100, total: 100 } },
              response: { failures: [] },
            })
          );

          clusterClient.asCurrentUser.delete.mockResponseOnce(
            createMockDeleteResponse({ result: 'not_found' })
          );

          const updatedOp = await service.processNextStep(reindexOp);
          expect(updatedOp.attributes.lastCompletedStep).toEqual(ReindexStep.reindexCompleted);
          expect(updatedOp.attributes.reindexTaskPercComplete).toEqual(1);
          expect(clusterClient.asCurrentUser.delete).toHaveBeenCalledWith({
            index: '.tasks',
            id: 'xyz',
          });
          expect(log.warn).toHaveBeenCalledTimes(0); // Do not log anything in this case
        });

        it('does not throw if task doc deletion throws', async () => {
          clusterClient.asCurrentUser.tasks.get.mockResponseOnce(
            createMockTaskResponse({
              completed: true,
              task: { status: { created: 100, total: 100 } },
              response: { failures: [] },
            })
          );

          clusterClient.asCurrentUser.delete.mockRejectedValue(new Error('FAILED!'));

          const updatedOp = await service.processNextStep(reindexOp);
          expect(updatedOp.attributes.lastCompletedStep).toEqual(ReindexStep.reindexCompleted);
          expect(updatedOp.attributes.reindexTaskPercComplete).toEqual(1);
          expect(clusterClient.asCurrentUser.delete).toHaveBeenCalledWith({
            index: '.tasks',
            id: 'xyz',
          });
          expect(log.warn).toHaveBeenCalledTimes(1);
          expect(log.warn).toHaveBeenCalledWith(new Error('FAILED!'));
        });

        it.each([401, 403])(
          'does not throw if task doc deletion throws AND does not log due to missing access permission: %d',
          async (statusCode) => {
            clusterClient.asCurrentUser.tasks.get.mockResponseOnce(
              createMockTaskResponse({
                completed: true,
                task: { status: { created: 100, total: 100 } },
                response: { failures: [] },
              })
            );

            const e = new Error();
            Object.defineProperty(e, 'statusCode', { value: statusCode });
            clusterClient.asCurrentUser.delete.mockRejectedValue(e);

            const updatedOp = await service.processNextStep(reindexOp);
            expect(updatedOp.attributes.lastCompletedStep).toEqual(ReindexStep.reindexCompleted);
            expect(updatedOp.attributes.reindexTaskPercComplete).toEqual(1);
            expect(log.warn).toHaveBeenCalledTimes(0);
          }
        );
      });

      describe('reindex task failed', () => {
        it('marks reindex as failed and cleans up when task completes with a top-level error and no response', async () => {
          clusterClient.asCurrentUser.tasks.get.mockResponseOnce(
            createMockTaskResponse({
              completed: true,
              task: { status: { created: 0, total: 100 } },
              error: {
                type: 'circuit_breaking_exception',
                reason: '[parent] Data too large',
              },
            })
          );

          const updatedOp = await service.processNextStep(reindexOp);

          expect(updatedOp.attributes.status).toEqual(ReindexStatus.failed);
          expect(updatedOp.attributes.lastCompletedStep).toEqual(ReindexStep.reindexStarted);
          expect(updatedOp.attributes.errorMessage).toContain('Reindexing failed:');
          expect(updatedOp.attributes.errorMessage).toContain('circuit_breaking_exception');
          expect(log.error).toHaveBeenCalledTimes(1);
          expectCleanupAndNoTaskDeletion();
        });

        it('marks reindex as failed and cleans up when task completes without a response', async () => {
          clusterClient.asCurrentUser.tasks.get.mockResponseOnce(
            createMockTaskResponse({
              completed: true,
              task: { status: { created: 0, total: 100 } },
            })
          );

          const updatedOp = await service.processNextStep(reindexOp);

          expect(updatedOp.attributes.status).toEqual(ReindexStatus.failed);
          expect(updatedOp.attributes.lastCompletedStep).toEqual(ReindexStep.reindexStarted);
          expect(updatedOp.attributes.errorMessage).toContain(
            'Reindexing task completed without a response:'
          );
          expect(log.error).toHaveBeenCalledTimes(1);
          expectCleanupAndNoTaskDeletion();
        });

        it('marks reindex as failed and cleans up when task status.canceled has a non-user reason', async () => {
          clusterClient.asCurrentUser.tasks.get.mockResponseOnce(
            createMockTaskResponse({
              completed: true,
              task: { status: { created: 10, total: 100, canceled: 'node shutdown' } },
              response: { failures: [] },
            })
          );

          const updatedOp = await service.processNextStep(reindexOp);

          expect(updatedOp.attributes.status).toEqual(ReindexStatus.failed);
          expect(updatedOp.attributes.lastCompletedStep).toEqual(ReindexStep.reindexStarted);
          expect(updatedOp.attributes.errorMessage).toContain(
            'Reindexing task was canceled unexpectedly:'
          );
          expect(updatedOp.attributes.errorMessage).toContain('node shutdown');
          expect(log.error).toHaveBeenCalledTimes(1);
          expectCleanupAndNoTaskDeletion();
        });

        it('marks reindex as failed and cleans up when task.cancelled is true without user request reason', async () => {
          clusterClient.asCurrentUser.tasks.get.mockResponseOnce(
            createMockTaskResponse({
              completed: true,
              task: { cancelled: true, status: { created: 10, total: 100 } },
              response: { failures: [] },
            })
          );

          const updatedOp = await service.processNextStep(reindexOp);

          expect(updatedOp.attributes.status).toEqual(ReindexStatus.failed);
          expect(updatedOp.attributes.lastCompletedStep).toEqual(ReindexStep.reindexStarted);
          expect(updatedOp.attributes.errorMessage).toContain(
            'Reindexing task was canceled unexpectedly:'
          );
          expect(log.error).toHaveBeenCalledTimes(1);
          expectCleanupAndNoTaskDeletion();
        });

        it('marks reindex as failed and cleans up when task response has timed_out: true', async () => {
          clusterClient.asCurrentUser.tasks.get.mockResponseOnce(
            createMockTaskResponse({
              completed: true,
              task: { status: { created: 50, total: 100 } },
              response: { timed_out: true, failures: [] },
            })
          );

          const updatedOp = await service.processNextStep(reindexOp);

          expect(updatedOp.attributes.status).toEqual(ReindexStatus.failed);
          expect(updatedOp.attributes.lastCompletedStep).toEqual(ReindexStep.reindexStarted);
          expect(updatedOp.attributes.errorMessage).toContain('Reindexing timed out:');
          expect(log.error).toHaveBeenCalledTimes(1);
          expectCleanupAndNoTaskDeletion();
        });

        it('marks reindex as failed and cleans up when task response contains failures', async () => {
          clusterClient.asCurrentUser.tasks.get.mockResponseOnce(
            createMockTaskResponse({
              completed: true,
              task: { status: { created: 99, total: 100 } },
              response: {
                timed_out: false,
                failures: [
                  {
                    index: defaultAttributes.newIndexName,
                    cause: { type: 'mapper_parsing_exception' },
                  },
                ],
              },
            })
          );

          const updatedOp = await service.processNextStep(reindexOp);

          expect(updatedOp.attributes.status).toEqual(ReindexStatus.failed);
          expect(updatedOp.attributes.lastCompletedStep).toEqual(ReindexStep.reindexStarted);
          expect(updatedOp.attributes.errorMessage).toContain('Reindexing failed:');
          expect(updatedOp.attributes.errorMessage).toContain('mapper_parsing_exception');
          expect(log.error).toHaveBeenCalledTimes(1);
          expectCleanupAndNoTaskDeletion();
        });
      });

      describe('reindex task is cancelled', () => {
        it('deletes task, updates status to cancelled', async () => {
          clusterClient.asCurrentUser.tasks.get.mockResponseOnce(
            createMockTaskResponse({
              completed: true,
              task: { status: { created: 100, total: 100, canceled: 'by user request' } },
            })
          );

          clusterClient.asCurrentUser.delete.mockResponseOnce(createMockDeleteResponse());

          const updatedOp = await service.processNextStep(reindexOp);
          expect(updatedOp.attributes.lastCompletedStep).toEqual(ReindexStep.reindexStarted);
          expect(updatedOp.attributes.status).toEqual(ReindexStatus.cancelled);
          expect(clusterClient.asCurrentUser.delete).toHaveBeenLastCalledWith({
            index: '.tasks',
            id: 'xyz',
          });
        });
      });
    });

    describe('reindexCompleted', () => {
      const reindexOp = {
        id: '1',
        attributes: {
          ...defaultAttributes,
          lastCompletedStep: ReindexStep.reindexCompleted,
          reindexOptions: { openAndClose: false },
          backupSettings: {},
        },
      } as ReindexSavedObject;

      it('restores the settings (all to null), and updates lastCompletedStep', async () => {
        // Setup empty flatSettings with no warnings
        actions.getFlatSettings.mockResolvedValueOnce({
          settings: {
            'index.provided_name': 'myIndex',
          },
          mappings: {},
        });

        clusterClient.asCurrentUser.indices.putSettings.mockResponseOnce({ acknowledged: true });
        const updatedOp = await service.processNextStep(reindexOp);
        expect(updatedOp.attributes.lastCompletedStep).toEqual(ReindexStep.indexSettingsRestored);
        expect(clusterClient.asCurrentUser.indices.putSettings).toHaveBeenCalledWith({
          index: reindexOp.attributes.newIndexName,
          reopen: true,
          settings: {
            'index.number_of_replicas': null,
            'index.refresh_interval': null,
            'index.lifecycle.skip': null,
          },
        });
      });

      it('restores the original settings, and updates lastCompletedStep', async () => {
        // Setup empty flatSettings with no warnings
        actions.getFlatSettings.mockResolvedValueOnce({
          settings: {
            'index.provided_name': 'myIndex',
          },
          mappings: {},
        });

        clusterClient.asCurrentUser.indices.putSettings.mockResponseOnce({ acknowledged: true });
        const reindexOpWithBackupSettings = {
          ...reindexOp,
          attributes: {
            ...reindexOp.attributes,
            backupSettings: {
              'index.number_of_replicas': 7,
              'index.refresh_interval': 1,
              'index.lifecycle.skip': true,
            },
          },
        };
        const updatedOp = await service.processNextStep(reindexOpWithBackupSettings);
        expect(updatedOp.attributes.lastCompletedStep).toEqual(ReindexStep.indexSettingsRestored);
        expect(clusterClient.asCurrentUser.indices.putSettings).toHaveBeenCalledWith({
          index: reindexOp.attributes.newIndexName,
          reopen: true,
          settings: {
            'index.number_of_replicas': 7,
            'index.refresh_interval': 1,
            'index.lifecycle.skip': true,
          },
        });
      });

      it('removes deprecated settings during restoration', async () => {
        // Setup flatSettings to include a deprecated setting warning
        actions.getFlatSettings.mockResolvedValueOnce({
          settings: {
            'index.provided_name': 'myIndex',
            'index.force_memory_term_dictionary': 'true',
            'index.soft_deletes.enabled': 'true',
          },
          mappings: {},
        });

        clusterClient.asCurrentUser.indices.putSettings.mockResponseOnce({ acknowledged: true });

        const updatedOp = await service.processNextStep(reindexOp);
        expect(updatedOp.attributes.lastCompletedStep).toEqual(ReindexStep.indexSettingsRestored);

        // Check that deprecated settings are removed (set to null)
        expect(clusterClient.asCurrentUser.indices.putSettings).toHaveBeenCalledWith(
          expect.objectContaining({
            index: reindexOp.attributes.newIndexName,
            settings: expect.objectContaining({
              'index.number_of_replicas': null,
              'index.refresh_interval': null,
              'index.force_memory_term_dictionary': null,
              'index.soft_deletes.enabled': null,
            }),
          })
        );

        // Check that a log was created about removing the settings
        expect(log.info).toHaveBeenCalledWith(
          expect.stringContaining('Removing deprecated settings')
        );
      });

      it('fails if the request is not acknowledged', async () => {
        clusterClient.asCurrentUser.indices.putSettings.mockResponseOnce({ acknowledged: false });
        const updatedOp = await service.processNextStep(reindexOp);
        expect(updatedOp.attributes.lastCompletedStep).toEqual(ReindexStep.reindexCompleted);
        expect(updatedOp.attributes.status).toEqual(ReindexStatus.failed);
        expect(updatedOp.attributes.errorMessage).not.toBeNull();
        expect(log.error).toHaveBeenCalledWith(expect.any(String));
      });

      it('fails if the request fails', async () => {
        clusterClient.asCurrentUser.indices.putSettings.mockRejectedValueOnce(new Error('blah!'));
        const updatedOp = await service.processNextStep(reindexOp);
        expect(updatedOp.attributes.lastCompletedStep).toEqual(ReindexStep.reindexCompleted);
        expect(updatedOp.attributes.status).toEqual(ReindexStatus.failed);
        expect(updatedOp.attributes.errorMessage).not.toBeNull();
        expect(log.error).toHaveBeenCalledWith(expect.any(String));
      });
    });

    describe('indexSettingsRestored', () => {
      const reindexOp = {
        id: '1',
        attributes: {
          ...defaultAttributes,
          lastCompletedStep: ReindexStep.indexSettingsRestored,
          reindexOptions: { openAndClose: false },
        },
      } as ReindexSavedObject;

      it('switches aliases, sets as complete, and updates lastCompletedStep', async () => {
        clusterClient.asCurrentUser.indices.getAlias.mockResponseOnce({ myIndex: { aliases: {} } });
        clusterClient.asCurrentUser.indices.updateAliases.mockResponseOnce({ acknowledged: true });
        const updatedOp = await service.processNextStep(reindexOp);
        expect(updatedOp.attributes.lastCompletedStep).toEqual(ReindexStep.aliasCreated);
        expect(clusterClient.asCurrentUser.indices.updateAliases).toHaveBeenCalledWith({
          actions: [
            { add: { index: 'myIndex-reindex-0', alias: 'myIndex', is_hidden: false } },
            { remove_index: { index: 'myIndex' } },
          ],
        });
      });

      it.each([true, 'true'])(
        'switches aliases, passing on hidden status of index to alias if defined (hidden value: %p)',
        async (hidden) => {
          clusterClient.asCurrentUser.indices.getAlias.mockResponseOnce({
            myIndex: { aliases: {} },
          });
          clusterClient.asCurrentUser.indices.getSettings.mockResponseOnce({
            myIndex: { settings: { index: { hidden } } },
          });
          clusterClient.asCurrentUser.indices.updateAliases.mockResponseOnce({
            acknowledged: true,
          });
          const updatedOp = await service.processNextStep(reindexOp);
          expect(updatedOp.attributes.lastCompletedStep).toEqual(ReindexStep.aliasCreated);
          expect(clusterClient.asCurrentUser.indices.updateAliases).toHaveBeenCalledWith({
            actions: [
              { add: { index: 'myIndex-reindex-0', alias: 'myIndex', is_hidden: true } },
              { remove_index: { index: 'myIndex' } },
            ],
          });
        }
      );

      it('moves existing aliases over to new index', async () => {
        clusterClient.asCurrentUser.indices.get.mockResponseOnce({
          myIndex: {
            aliases: {
              myAlias: {},
              myFilteredAlias: { filter: { term: { https: true } } },
              myHiddenAlias: { is_hidden: true },
            },
          },
        });

        clusterClient.asCurrentUser.indices.updateAliases.mockResponseOnce({ acknowledged: true });

        const updatedOp = await service.processNextStep(reindexOp);
        expect(updatedOp.attributes.lastCompletedStep).toEqual(ReindexStep.aliasCreated);
        expect(clusterClient.asCurrentUser.indices.updateAliases).toHaveBeenCalledWith({
          actions: [
            { add: { index: 'myIndex-reindex-0', alias: 'myIndex', is_hidden: false } },
            { remove_index: { index: 'myIndex' } },
            { add: { index: 'myIndex-reindex-0', alias: 'myAlias' } },
            {
              add: {
                index: 'myIndex-reindex-0',
                alias: 'myFilteredAlias',
                filter: { term: { https: true } },
              },
            },
            {
              add: {
                index: 'myIndex-reindex-0',
                alias: 'myHiddenAlias',
                is_hidden: true,
              },
            },
          ],
        });
      });

      it('fails if switching aliases is not acknowledged', async () => {
        clusterClient.asCurrentUser.indices.updateAliases.mockResponseOnce({ acknowledged: false });
        const updatedOp = await service.processNextStep(reindexOp);
        expect(updatedOp.attributes.lastCompletedStep).toEqual(ReindexStep.indexSettingsRestored);
        expect(updatedOp.attributes.status).toEqual(ReindexStatus.failed);
        expect(updatedOp.attributes.errorMessage).not.toBeNull();
        expect(log.error).toHaveBeenCalledWith(expect.any(String));
      });

      it('fails if switching aliases fails', async () => {
        clusterClient.asCurrentUser.indices.updateAliases.mockRejectedValueOnce(new Error('blah!'));
        const updatedOp = await service.processNextStep(reindexOp);
        expect(updatedOp.attributes.lastCompletedStep).toEqual(ReindexStep.indexSettingsRestored);
        expect(updatedOp.attributes.status).toEqual(ReindexStatus.failed);
        expect(updatedOp.attributes.errorMessage).not.toBeNull();
        expect(log.error).toHaveBeenCalledWith(expect.any(String));
      });
    });

    describe('aliasCreated', () => {
      const reindexOp = {
        id: '1',
        attributes: {
          ...defaultAttributes,
          lastCompletedStep: ReindexStep.aliasCreated,
        },
      } as ReindexSavedObject;

      it('sets reindex status as complete', async () => {
        await service.processNextStep(reindexOp);
        expect(actions.updateReindexOp).toHaveBeenCalledWith(reindexOp, {
          status: ReindexStatus.completed,
        });
      });
    });
  });
});
