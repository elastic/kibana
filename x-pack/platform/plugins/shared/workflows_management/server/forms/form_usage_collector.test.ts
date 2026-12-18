/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock, elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { savedObjectsRepositoryMock } from '@kbn/core-saved-objects-api-server-mocks';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import {
  createCollectorFetchContextMock,
  createUsageCollectionSetupMock,
} from '@kbn/usage-collection-plugin/server/mocks';
import { WORKFLOW_FORM_SAVED_OBJECT_TYPE } from './form_saved_object';
import { registerFormsUsageCollector } from './form_usage_collector';
import { EMPTY_FORMS_USAGE_TASK_STATE, FORMS_USAGE_TASK_ID } from './form_usage_task';
import { workflowIndexName } from '../storage/workflow_storage';

const SECRET_LINK = { level: 'secret_link' as const };

const withFormTriggers = (count: number) => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  esClient.count.mockResolvedValue({ count, _shards: { total: 1, successful: 1, failed: 0 } });
  return { ...createCollectorFetchContextMock(), esClient };
};

const TASK_STATE = {
  ...EMPTY_FORMS_USAGE_TASK_STATE,
  online_without_submissions_30d: 2,
};

const setup = ({ canEncrypt = true, taskRan = true } = {}) => {
  const usageCollection = createUsageCollectionSetupMock();
  const coreStart = coreMock.createStart();
  const taskManager = taskManagerMock.createStart();
  if (taskRan) {
    taskManager.get.mockResolvedValue(taskManagerMock.createTask({ state: TASK_STATE }));
  } else {
    taskManager.get.mockRejectedValue(new Error('Not found'));
  }
  const getStartServices = jest.fn().mockResolvedValue([coreStart, { taskManager }, {}]);
  const repository = savedObjectsRepositoryMock.create();
  coreStart.savedObjects.createInternalRepository.mockReturnValue(repository);
  const finder = {
    find: jest.fn(async function* () {
      yield {
        saved_objects: [
          { attributes: { workflowId: 'a', access: SECRET_LINK, enabled: true } },
          { attributes: { workflowId: 'b', access: SECRET_LINK, enabled: false } },
        ],
      };
      yield { saved_objects: [{ attributes: { workflowId: 'c', access: null, enabled: true } }] };
    }),
    close: jest.fn(),
  };
  repository.createPointInTimeFinder.mockReturnValue(
    finder as unknown as ReturnType<typeof repository.createPointInTimeFinder>
  );

  registerFormsUsageCollector({ usageCollection, getStartServices, canEncrypt });
  const collector = usageCollection.makeUsageCollector.mock.results[0].value;
  return { usageCollection, coreStart, repository, finder, collector, taskManager };
};

describe('registerFormsUsageCollector', () => {
  it('registers the workflows_forms collector', () => {
    const { usageCollection, collector } = setup();

    expect(usageCollection.makeUsageCollector).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'workflows_forms' })
    );
    expect(usageCollection.registerCollector).toHaveBeenCalledWith(collector);
  });

  it('counts form triggers, published and online forms, and adds the task stats', async () => {
    const { collector, coreStart, repository, finder, taskManager } = setup();
    const context = withFormTriggers(4);

    // A form trigger without a form object, as a save without an encryption key leaves, counts too.
    await expect(collector.fetch(context)).resolves.toEqual({
      ...TASK_STATE,
      form_triggers: 4,
      published: 2,
      online: 1,
    });
    expect(context.esClient.count).toHaveBeenCalledWith(
      expect.objectContaining({ index: workflowIndexName, ignore_unavailable: true })
    );
    expect(coreStart.savedObjects.createInternalRepository).toHaveBeenCalledWith([
      WORKFLOW_FORM_SAVED_OBJECT_TYPE,
    ]);
    // Never reads the secret or its hash.
    expect(repository.createPointInTimeFinder).toHaveBeenCalledWith(
      expect.objectContaining({ namespaces: ['*'], fields: ['workflowId', 'access', 'enabled'] })
    );
    expect(finder.close).toHaveBeenCalled();
    expect(taskManager.get).toHaveBeenCalledWith(FORMS_USAGE_TASK_ID);
  });

  it('reports no form online without an encryption key', async () => {
    const { collector } = setup({ canEncrypt: false });

    await expect(collector.fetch(withFormTriggers(3))).resolves.toEqual(
      expect.objectContaining({ form_triggers: 3, published: 2, online: 0 })
    );
  });

  it('reports empty task stats before the first task run', async () => {
    const { collector } = setup({ taskRan: false });

    await expect(collector.fetch(withFormTriggers(0))).resolves.toEqual(
      expect.objectContaining(EMPTY_FORMS_USAGE_TASK_STATE)
    );
  });
});
