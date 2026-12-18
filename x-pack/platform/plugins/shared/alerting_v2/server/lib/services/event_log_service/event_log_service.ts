/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { inject, injectable } from 'inversify';
import { PluginSetup } from '@kbn/core-di';
import type { ElasticsearchClient } from '@kbn/core/server';
import type {
  IEvent,
  IEventLogger,
  IEventLogService,
  IValidatedEvent,
} from '@kbn/event-log-plugin/server';
import type { ActionPolicyEventAction } from './constants';
import type { AlertingServerSetupDependencies } from '../../../types';
import { EsServiceInternalToken } from '../es_service/tokens';
import { LoggerServiceToken, type LoggerServiceContract } from '../logger_service/logger_service';
import { ALERTING_LOG_CODES } from '../../errors/error_codes';
import { EventLoggerToken } from './tokens';
import { buildFindActionPolicyEventsQuery } from './queries/action_policy_events_query';
import { buildRuleExecutionsQuery } from './queries/rule_executions_query';
import { buildLatestAlertDeletionRunQuery } from './queries/latest_alert_deletion_run_query';
import { normalizeRuleExecution } from './normalizers/rule_execution_normalizer';
import type {
  AlertDeletionRun,
  FindRuleExecutionsQuery,
  PaginatedResult,
  RuleExecution,
} from './types';

const DEFAULT_PAGE_SIZE = 50;
const DEFAULT_PAGE = 1;

export interface FindActionPolicyExecutionEventsParams {
  spaceId: string;
  startDate: string;
  endDate?: string;
  sortOrder?: 'asc' | 'desc';
  page?: number;
  perPage?: number;
  actions?: ActionPolicyEventAction[];
  policyIds?: string[];
  ruleIds?: string[];
  mandatoryRuleIds?: string[];
  alertIds?: string[];
}

export interface FindActionPolicyExecutionEventsResult {
  events: IValidatedEvent[];
  page: number;
  perPage: number;
  total: number;
}

interface AlertDeletionEventSource {
  '@timestamp'?: string;
  kibana?: {
    task?: {
      data?: {
        alert_deletion?: { status?: AlertDeletionRun['status']; alerts_deleted?: number };
      };
    };
  };
}

export interface EventLogServiceContract {
  logEvent(event: IEvent, id?: string): void;
  findActionPolicyExecutionEvents(
    params: FindActionPolicyExecutionEventsParams
  ): Promise<FindActionPolicyExecutionEventsResult>;
  findRuleExecutions(query: FindRuleExecutionsQuery): Promise<PaginatedResult<RuleExecution>>;
  findLatestAlertDeletionRun(spaceId: string): Promise<AlertDeletionRun | null>;
}

@injectable()
export class EventLogService implements EventLogServiceContract {
  private readonly logger: LoggerServiceContract;

  constructor(
    @inject(EventLoggerToken) private readonly eventLogger: IEventLogger,
    @inject(PluginSetup<AlertingServerSetupDependencies['eventLog']>('eventLog'))
    private readonly eventLogService: IEventLogService,
    @inject(EsServiceInternalToken) private readonly esClient: ElasticsearchClient,
    @inject(LoggerServiceToken) loggerService: LoggerServiceContract
  ) {
    this.logger = loggerService.forSubsystem('executionHistory');
  }

  public logEvent(event: IEvent, id?: string): void {
    this.eventLogger.logEvent(event, id);
  }

  public async findActionPolicyExecutionEvents({
    spaceId,
    startDate,
    endDate,
    sortOrder,
    page = DEFAULT_PAGE,
    perPage = DEFAULT_PAGE_SIZE,
    actions,
    policyIds,
    ruleIds,
    mandatoryRuleIds,
    alertIds,
  }: FindActionPolicyExecutionEventsParams): Promise<FindActionPolicyExecutionEventsResult> {
    const body = buildFindActionPolicyEventsQuery({
      spaceId,
      startDate,
      endDate,
      sortOrder,
      actions,
      policyIds,
      ruleIds,
      mandatoryRuleIds,
      alertIds,
      page,
      perPage,
    });
    const index = this.eventLogService.getIndexPattern();

    const response = await this.esClient.search<IValidatedEvent>({ index, ...body });

    const events = response.hits.hits.map((hit) => hit._source as IValidatedEvent);

    return {
      events,
      page,
      perPage,
      total: extractTotal(response.hits.total),
    };
  }

  /**
   * Reads `task-run` events for alerting_v2 rule executor tasks from the
   * event log service.
   *
   * Implementation goes directly against ES with the index pattern resolved
   * from {@link IEventLogService.getIndexPattern} so we adapt to event-log
   * index versioning automatically.
   */
  public async findRuleExecutions(
    query: FindRuleExecutionsQuery
  ): Promise<PaginatedResult<RuleExecution>> {
    const index = this.eventLogService.getIndexPattern();
    const body = buildRuleExecutionsQuery(query);

    const response = await this.esClient.search<IValidatedEvent>({ index, ...body });

    const items: RuleExecution[] = [];

    for (const hit of response.hits.hits) {
      const normalized = normalizeRuleExecution(hit._id, hit._source as IValidatedEvent);
      if (normalized !== null) {
        items.push(normalized);
      }
    }

    const droppedCount = response.hits.hits.length - items.length;

    if (droppedCount > 0) {
      // Defense-in-depth signal — `buildRuleExecutionsQuery` filters out
      // every shape the normalizer would reject (missing `event.start` /
      // `event.end`, out-of-set `event.outcome`, wrong task-id prefix), so
      // this branch should never run in steady state. Emission of the log
      // code points at either upstream schema drift in Task Manager or a
      // filter in the query that has fallen out of sync with the
      // normalizer.
      this.logger.warn({
        message: () =>
          `Rule execution history normalizer dropped ${droppedCount} of ` +
          `${response.hits.hits.length} task-run hits the ES query should have excluded`,
        code: ALERTING_LOG_CODES.EXECUTION_HISTORY_NORMALIZER_DEGRADED,
      });
    }

    return {
      items,
      total: extractTotal(response.hits.total),
      page: query.page,
      perPage: query.perPage,
    };
  }

  public async findLatestAlertDeletionRun(spaceId: string): Promise<AlertDeletionRun | null> {
    const response = await this.esClient.search<AlertDeletionEventSource>({
      index: this.eventLogService.getIndexPattern(),
      ignore_unavailable: true,
      ...buildLatestAlertDeletionRunQuery(spaceId),
    });

    const source = response.hits.hits[0]?._source;
    const run = source?.kibana?.task?.data?.alert_deletion;
    if (!source?.['@timestamp'] || !run?.status) {
      return null;
    }

    return {
      timestamp: source['@timestamp'],
      status: run.status,
      alertsDeleted: run.alerts_deleted ?? 0,
    };
  }
}

/**
 * Reads either the plain number (legacy clients) or the `{ value, relation }`
 * object that ES returns under `hits.total`. When `track_total_hits` is left
 * to its default, the relation may be `gte` with a capped value; we surface
 * that capped number unchanged.
 */
const extractTotal = (
  total: number | { value: number; relation?: 'eq' | 'gte' } | undefined
): number => {
  if (typeof total === 'number') return total;
  return total?.value ?? 0;
};
