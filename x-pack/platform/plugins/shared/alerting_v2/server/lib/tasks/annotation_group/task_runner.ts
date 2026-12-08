/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ElasticsearchClient,
  ISavedObjectsRepository,
  SavedObjectsClientContract,
} from '@kbn/core/server';
import { PluginStart } from '@kbn/core-di';
import { CoreStart } from '@kbn/core-di-server';
import type { RunContext, RunResult } from '@kbn/task-manager-plugin/server/task';
import { inject, injectable } from 'inversify';
import { ALERTING_LOG_CODES } from '../../errors/error_codes';
import { LoggerServiceToken } from '../../services/logger_service/logger_service';
import type { LoggerServiceContract } from '../../services/logger_service/logger_service';
import type { AlertingTaskRunner } from '../../services/task_run_scope_service/create_task_runner';
import { RULE_SAVED_OBJECT_TYPE } from '../../../saved_objects';
import type { AlertingServerStartDependencies } from '../../../types';
import { EsServiceInternalToken } from '../../services/es_service/tokens';
import { buildAnnotationGroup } from './annotation_group_definition';
import { ensureRuleEventsDataView } from './rule_events_data_view';
import {
  ANNOTATION_GROUP_TASK_INTERVAL,
  EVENT_ANNOTATION_GROUP_SAVED_OBJECT_TYPE,
  getAnnotationGroupSavedObjectId,
} from './constants';

type TaskRunParams = Pick<RunContext, 'signal'>;

const SPACE_SAVED_OBJECT_TYPE = 'space';
const MAX_SPACES = 10000;

@injectable()
export class AnnotationGroupTaskRunner implements AlertingTaskRunner {
  private readonly logger: LoggerServiceContract;
  private readonly repository: ISavedObjectsRepository;

  constructor(
    @inject(LoggerServiceToken) loggerService: LoggerServiceContract,
    @inject(CoreStart('savedObjects'))
    private readonly savedObjects: {
      createInternalRepository: (types?: string[]) => ISavedObjectsRepository;
      getUnsafeInternalClient: () => SavedObjectsClientContract & {
        asScopedToNamespace: (namespace: string) => SavedObjectsClientContract;
      };
    },
    @inject(PluginStart<AlertingServerStartDependencies['dataViews']>('dataViews'))
    private readonly dataViews: AlertingServerStartDependencies['dataViews'],
    @inject(EsServiceInternalToken) private readonly esClient: ElasticsearchClient
  ) {
    this.logger = loggerService.forSubsystem('tasks');
    // `space` and the rule type are hidden, so the repository has to opt into them.
    // The annotation group type is not hidden.
    this.repository = this.savedObjects.createInternalRepository([
      SPACE_SAVED_OBJECT_TYPE,
      RULE_SAVED_OBJECT_TYPE,
    ]);
  }

  public async run({ signal }: TaskRunParams): Promise<RunResult> {
    const spaceIds = await this.listSpaceIds();

    for (const spaceId of spaceIds) {
      if (signal.aborted) {
        break;
      }
      try {
        if (await this.hasRules(spaceId)) {
          await this.upsertAnnotationGroup(spaceId);
        }
      } catch (error) {
        // One failing space must not stop the others. It is retried on the next run.
        this.logger.warn({
          error,
          code: ALERTING_LOG_CODES.TASKS_ANNOTATION_GROUP_RUN_FAILED,
          labels: { space_id: spaceId },
        });
      }
    }

    return { state: {}, schedule: { interval: ANNOTATION_GROUP_TASK_INTERVAL } };
  }

  private async listSpaceIds(): Promise<string[]> {
    try {
      const { saved_objects: spaces } = await this.repository.find({
        type: SPACE_SAVED_OBJECT_TYPE,
        perPage: MAX_SPACES,
        fields: [],
      });
      return spaces.map(({ id }) => id);
    } catch (error) {
      this.logger.warn({
        error,
        code: ALERTING_LOG_CODES.TASKS_ANNOTATION_GROUP_RUN_FAILED,
      });
      return [];
    }
  }

  private async hasRules(spaceId: string): Promise<boolean> {
    const { total } = await this.repository.find({
      type: RULE_SAVED_OBJECT_TYPE,
      namespaces: [spaceId],
      perPage: 0,
    });
    return total > 0;
  }

  /**
   * Makes sure the space's managed data view exists, then creates the group, or overwrites it
   * with the current definition, so a change to the query reaches spaces that already have it.
   */
  private async upsertAnnotationGroup(spaceId: string): Promise<void> {
    const dataViewId = await ensureRuleEventsDataView({
      dataViews: this.dataViews,
      savedObjectsClient: this.savedObjects.getUnsafeInternalClient().asScopedToNamespace(spaceId),
      esClient: this.esClient,
      spaceId,
    });
    const { attributes, references } = buildAnnotationGroup(spaceId, dataViewId);

    await this.repository.create(EVENT_ANNOTATION_GROUP_SAVED_OBJECT_TYPE, attributes, {
      id: getAnnotationGroupSavedObjectId(spaceId),
      overwrite: true,
      namespace: spaceId,
      references,
    });
  }
}
