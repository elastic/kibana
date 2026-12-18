/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { ElasticsearchClient } from '@kbn/core/server';
import { PluginStart } from '@kbn/core-di';
import { CoreStart, Request } from '@kbn/core-di-server';
import type { KibanaRequest } from '@kbn/core-http-server';
import { SavedObjectsErrorHelpers } from '@kbn/core-saved-objects-server';
import type { SecurityServiceStart } from '@kbn/core-security-server';
import type { TaskManagerStartContract } from '@kbn/task-manager-plugin/server';
import { inject, injectable } from 'inversify';
import { ALERTING_ERROR_CODES } from '../../errors/error_codes';
import {
  ALERT_DELETION_SCHEDULE_AUDIT_ACTION,
  ALERT_DELETION_TASK_TYPE,
  getAdhocAlertDeletionTaskId,
  getAlertDeletionSpaceScope,
  PREVIEW_BUDGET_MS,
} from '../../tasks/alert_deletion/constants';
import { countSelectedAlerts, getCutoffs } from '../../tasks/alert_deletion/select_alerts';
import type { AlertDeletionTaskParams } from '../../tasks/alert_deletion/task_definition';
import { EsServiceInternalToken } from '../es_service/tokens';
import type { EventLogServiceContract } from '../event_log_service/event_log_service';
import { EventLogServiceToken } from '../event_log_service/tokens';
import type { AlertDeletionRun } from '../event_log_service/types';
import { RequestSpaceIdToken } from '../spaces_service/tokens';

export interface AlertDeletionThresholds {
  activeThresholdDays?: number;
  inactiveThresholdDays?: number;
}

export interface AlertDeletionPreview {
  count: number;
  /** `true` when the preview ran out of time; `count` is then a lower bound. */
  isPartial: boolean;
}

/** Previews, schedules and reports alert deletions in the space of the current request. */
@injectable()
export class AlertDeletionService {
  constructor(
    @inject(Request) private readonly request: KibanaRequest,
    @inject(RequestSpaceIdToken) private readonly spaceId: string,
    @inject(EsServiceInternalToken) private readonly esClient: ElasticsearchClient,
    @inject(PluginStart<TaskManagerStartContract>('taskManager'))
    private readonly taskManager: TaskManagerStartContract,
    @inject(CoreStart('security')) private readonly security: SecurityServiceStart,
    @inject(EventLogServiceToken) private readonly eventLogService: EventLogServiceContract
  ) {}

  public async preview(thresholds: AlertDeletionThresholds): Promise<AlertDeletionPreview> {
    const controller = new AbortController();
    const subscription = this.request.events.aborted$.subscribe(() => controller.abort());
    const budget = new AbortController();
    const budgetTimer = setTimeout(() => budget.abort(), PREVIEW_BUDGET_MS);
    try {
      const { count, complete } = await countSelectedAlerts({
        esClient: this.esClient,
        spaceId: this.spaceId,
        cutoffs: getCutoffs(thresholds, Date.now()),
        signal: controller.signal,
        budgetSignal: budget.signal,
      });
      return { count, isPartial: !complete };
    } finally {
      clearTimeout(budgetTimer);
      subscription.unsubscribe();
    }
  }

  public async schedule({
    activeThresholdDays,
    inactiveThresholdDays,
  }: AlertDeletionThresholds): Promise<void> {
    const { spaceId } = this;
    const params: AlertDeletionTaskParams = {
      mode: 'adhoc',
      spaceId,
      ...(activeThresholdDays !== undefined ? { activeThresholdDays } : {}),
      ...(inactiveThresholdDays !== undefined ? { inactiveThresholdDays } : {}),
    };

    try {
      await this.taskManager.schedule({
        id: getAdhocAlertDeletionTaskId(spaceId),
        taskType: ALERT_DELETION_TASK_TYPE,
        scope: [getAlertDeletionSpaceScope(spaceId)],
        params,
        state: { cleanup: null },
      });
    } catch (error) {
      this.auditSchedule(error instanceof Error ? error : new Error(String(error)));
      if (SavedObjectsErrorHelpers.isConflictError(error)) {
        throw Boom.conflict(`An alert deletion is already running in space [id=${spaceId}]`, {
          code: ALERTING_ERROR_CODES.ALERT_DELETION_ALREADY_RUNNING,
          details: { space_id: spaceId },
        });
      }
      throw error;
    }

    this.auditSchedule();
  }

  public async getLastRun(): Promise<AlertDeletionRun | null> {
    return this.eventLogService.findLatestAlertDeletionRun(this.spaceId);
  }

  private auditSchedule(error?: Error): void {
    this.security.audit.asScoped(this.request).log({
      message: error
        ? `Failed attempt to schedule deletion task for alerts in space [id=${this.spaceId}]`
        : `User has scheduled deletion task for alerts in space [id=${this.spaceId}]`,
      event: {
        action: ALERT_DELETION_SCHEDULE_AUDIT_ACTION,
        category: ['database'],
        type: ['deletion'],
        outcome: error ? 'failure' : 'success',
      },
      kibana: { space_id: this.spaceId },
      ...(error ? { error: { code: error.name, message: error.message } } : {}),
    });
  }
}
