/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { coreMock, loggingSystemMock, savedObjectsRepositoryMock } from '@kbn/core/server/mocks';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import type { RunContext } from '@kbn/task-manager-plugin/server';
import {
  createCollectorFetchContextMock,
  createUsageCollectionSetupMock,
} from '@kbn/usage-collection-plugin/server/mocks';
import { createCasesTelemetry } from '.';
import * as collection from './collect_telemetry_data';
import {
  CASE_FIELD_DEFINITION_SAVED_OBJECT,
  CASE_OBSERVABLE_SAVED_OBJECT,
  CASE_TELEMETRY_SAVED_OBJECT,
  CASE_TELEMETRY_SAVED_OBJECT_ID,
  CASE_TEMPLATE_SAVED_OBJECT,
  CASES_TELEMETRY_TASK_NAME,
} from '../../common/constants';
import type { ConfigType } from '../config';

const setupTelemetryTask = (templatesConfig?: ConfigType['templates']) => {
  const core = coreMock.createSetup();
  const taskManager = taskManagerMock.createSetup();
  const logger = loggingSystemMock.createLogger();
  const usageCollection = createUsageCollectionSetupMock();
  const repository = savedObjectsRepositoryMock.create();
  const coreStart = coreMock.createStart();
  coreStart.savedObjects.createInternalRepository.mockReturnValue(repository);
  core.getStartServices.mockResolvedValue([coreStart, {}, {}]);

  createCasesTelemetry({
    core,
    taskManager,
    usageCollection,
    logger,
    kibanaVersion: '8.0.0',
    templatesConfig,
  });

  const [[taskDefinitions]] = taskManager.registerTaskDefinitions.mock.calls;
  const collector = usageCollection.getCollectorByType('cases');
  if (!collector) throw new Error('Cases collector was not registered');

  return {
    coreStart,
    repository,
    logger,
    run: () => taskDefinitions[CASES_TELEMETRY_TASK_NAME].createTaskRunner({} as RunContext).run(),
    fetch: () => collector.fetch(createCollectorFetchContextMock()),
  };
};

describe('createCasesTelemetry', () => {
  afterEach(() => jest.restoreAllMocks());

  describe('saved object type allow-list', () => {
    const runTelemetryTask = async (templatesConfig?: ConfigType['templates']) => {
      jest.spyOn(collection, 'collectTelemetryData').mockResolvedValue({});
      const { run, coreStart } = setupTelemetryTask(templatesConfig);
      await run();
      const [allowedSavedObjectTypes] =
        coreStart.savedObjects.createInternalRepository.mock.calls[0];
      return { allowedSavedObjectTypes: allowedSavedObjectTypes ?? [] };
    };

    it.each<[string, ConfigType['templates'] | undefined, boolean]>([
      ['includes the templates type when the flag is enabled', { enabled: true }, true],
      ['excludes the templates type when the flag is disabled', { enabled: false }, false],
      ['excludes the templates type when the templates config is absent', undefined, false],
    ])('%s', async (_description, templatesConfig, expected) => {
      const { allowedSavedObjectTypes } = await runTelemetryTask(templatesConfig);

      expect(allowedSavedObjectTypes.includes(CASE_TEMPLATE_SAVED_OBJECT)).toBe(expected);
    });

    /**
     * The field-definition type is in the telemetry repository whether or not the flag is on,
     * so it is always readable.
     */
    it.each([true, false])(
      'always includes the field definition type regardless of the flag being %s',
      async (enabled) => {
        const { allowedSavedObjectTypes } = await runTelemetryTask({ enabled });

        expect(allowedSavedObjectTypes).toContain(CASE_FIELD_DEFINITION_SAVED_OBJECT);
      }
    );
  });

  describe('stored snapshot', () => {
    const priorScope = {
      total: 2,
      observables: { auto: { default: 1, custom: 0 }, manual: { default: 2, custom: 0 }, total: 3 },
      totalWithMaxObservables: 0,
    };
    const priorSnapshot = {
      cases: { all: priorScope, sec: priorScope, obs: priorScope, main: priorScope },
      userActions: { all: { total: 2 } },
    };
    const setupSnapshot = (hasPriorSnapshot: boolean) => {
      const task = setupTelemetryTask();
      const { repository } = task;
      if (hasPriorSnapshot) {
        repository.get.mockResolvedValue({
          type: CASE_TELEMETRY_SAVED_OBJECT,
          id: CASE_TELEMETRY_SAVED_OBJECT_ID,
          references: [],
          attributes: priorSnapshot,
        });
      } else {
        repository.get.mockRejectedValue(SavedObjectsErrorHelpers.createGenericNotFoundError());
      }
      repository.create.mockImplementation(async (type, attributes, options) => {
        const savedObject = { type, id: options?.id ?? '', references: [], attributes };
        repository.get.mockResolvedValue(savedObject);
        return savedObject;
      });
      return task;
    };

    it.each([true, false])(
      'writes fresh unrelated metrics without stale or zeroed observable counts (prior snapshot: %s)',
      async (hasPriorSnapshot) => {
        const { run, fetch, repository, logger } = setupSnapshot(hasPriorSnapshot);
        await expect(fetch()).resolves.toEqual(hasPriorSnapshot ? priorSnapshot : {});

        repository.find.mockResolvedValue({ total: 7, saved_objects: [], page: 1, per_page: 1 });
        repository.search.mockImplementation(async ({ type }) => {
          if (type.includes(CASE_OBSERVABLE_SAVED_OBJECT)) throw new Error('script unavailable');
          return {
            took: 0,
            timed_out: false,
            _shards: { total: 1, successful: 1, failed: 0 },
            hits: { hits: [] },
          };
        });

        await run();
        const snapshot = await fetch();
        expect(repository.create).toHaveBeenCalledWith(CASE_TELEMETRY_SAVED_OBJECT, snapshot, {
          id: CASE_TELEMETRY_SAVED_OBJECT_ID,
          overwrite: true,
        });
        expect(snapshot).toHaveProperty('cases.all.total', 7);
        expect(snapshot).toHaveProperty('userActions.all.total', 7);
        for (const scope of ['all', 'sec', 'obs', 'main']) {
          expect(snapshot).toHaveProperty(`cases.${scope}.status`);
          expect(snapshot).not.toHaveProperty(`cases.${scope}.observables`);
          expect(snapshot).not.toHaveProperty(`cases.${scope}.totalWithMaxObservables`);
        }
        expect(logger.warn).toHaveBeenCalledWith(
          'Omitting observable counts from Cases telemetry: Error: script unavailable'
        );
      }
    );

    it.each([true, false])(
      'does not write an empty snapshot on a fatal collection error (prior snapshot: %s)',
      async (hasPriorSnapshot) => {
        const { run, fetch, repository, logger } = setupSnapshot(hasPriorSnapshot);
        repository.find.mockRejectedValue(new Error('repository unavailable'));
        repository.search.mockRejectedValue(new Error('repository unavailable'));
        await run();
        expect(repository.create).not.toHaveBeenCalled();
        await expect(fetch()).resolves.toEqual(hasPriorSnapshot ? priorSnapshot : {});
        expect(logger.warn).toHaveBeenCalledWith(
          'Cases telemetry collection failed; leaving the stored snapshot unchanged: Error: repository unavailable'
        );
      }
    );
  });
});
