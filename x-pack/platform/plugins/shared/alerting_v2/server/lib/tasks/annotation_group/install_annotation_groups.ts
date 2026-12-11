/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ISavedObjectsRepository } from '@kbn/core/server';
import { ALERTING_LOG_CODES } from '../../errors/error_codes';
import type { LoggerServiceContract } from '../../services/logger_service/logger_service';
import type { AlertingServerStartDependencies } from '../../../types';
import { buildAnnotationGroup } from './annotation_group_definition';
import {
  EVENT_ANNOTATION_GROUP_SAVED_OBJECT_TYPE,
  LEGACY_ANNOTATION_GROUP_TASK_ID,
  getAnnotationGroupSavedObjectId,
} from './constants';

const SPACE_SAVED_OBJECT_TYPE = 'space';
const MAX_SPACES = 10000;

interface InstallAnnotationGroupsParams {
  logger: LoggerServiceContract;
  taskManager: AlertingServerStartDependencies['taskManager'];
  savedObjects: {
    createInternalRepository: (types?: string[]) => ISavedObjectsRepository;
  };
}

/**
 * Installs the managed alert episodes annotation group in every space, with that space's id,
 * overwriting the group with the current definition so a change to the query reaches spaces that
 * already have it. Runs once on start. Also removes the task that used to do this every 30 minutes.
 */
export const installAnnotationGroups = async ({
  logger,
  taskManager,
  savedObjects,
}: InstallAnnotationGroupsParams): Promise<void> => {
  await removeLegacyTask({ logger, taskManager });

  // `space` is hidden, so the repository has to opt into it. The annotation group type is not hidden.
  const repository = savedObjects.createInternalRepository([SPACE_SAVED_OBJECT_TYPE]);

  const spaceIds = await listSpaceIds({ logger, repository });

  for (const spaceId of spaceIds) {
    try {
      await upsertAnnotationGroup({ repository, spaceId });
    } catch (error) {
      // One failing space must not stop the others. It is retried on the next start.
      logger.warn({
        error,
        code: ALERTING_LOG_CODES.TASKS_ANNOTATION_GROUP_RUN_FAILED,
        labels: { space_id: spaceId },
      });
    }
  }
};

const removeLegacyTask = async ({
  logger,
  taskManager,
}: Pick<InstallAnnotationGroupsParams, 'logger' | 'taskManager'>): Promise<void> => {
  try {
    await taskManager.removeIfExists(LEGACY_ANNOTATION_GROUP_TASK_ID);
  } catch (error) {
    logger.warn({
      error,
      code: ALERTING_LOG_CODES.TASKS_REMOVE_FAILED,
      labels: { task_id: LEGACY_ANNOTATION_GROUP_TASK_ID },
    });
  }
};

const listSpaceIds = async ({
  logger,
  repository,
}: {
  logger: LoggerServiceContract;
  repository: ISavedObjectsRepository;
}): Promise<string[]> => {
  try {
    const { saved_objects: spaces } = await repository.find({
      type: SPACE_SAVED_OBJECT_TYPE,
      perPage: MAX_SPACES,
      fields: [],
    });
    return spaces.map(({ id }) => id);
  } catch (error) {
    logger.warn({
      error,
      code: ALERTING_LOG_CODES.TASKS_ANNOTATION_GROUP_RUN_FAILED,
    });
    return [];
  }
};

const upsertAnnotationGroup = async ({
  repository,
  spaceId,
}: {
  repository: ISavedObjectsRepository;
  spaceId: string;
}): Promise<void> => {
  const { attributes, references } = buildAnnotationGroup(spaceId);

  await repository.create(EVENT_ANNOTATION_GROUP_SAVED_OBJECT_TYPE, attributes, {
    id: getAnnotationGroupSavedObjectId(spaceId),
    overwrite: true,
    namespace: spaceId,
    references,
    // Shown read-only in the annotation library and in Lens: the plugin owns its content.
    managed: true,
  });
};
