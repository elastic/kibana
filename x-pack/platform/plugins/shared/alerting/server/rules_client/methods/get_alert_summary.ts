/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IEvent } from '@kbn/event-log-plugin/server';
import { isIntervalSchedule } from '@kbn/response-ops-scheduling-types';
import type { AlertSummary, SanitizedRuleWithLegacyId } from '../../types';
import { ReadOperations, AlertingAuthorizationEntity } from '../../authorization';
import { alertSummaryFromEventLog } from '../../lib/alert_summary_from_event_log';
import { parseDuration } from '../../../common/parse_duration';
import { parseDate } from '../common';
import type { RulesClientContext } from '../types';
import { getRule } from '../../application/rule/methods/get/get_rule';
import { RULE_SAVED_OBJECT_TYPE } from '../../saved_objects';

export interface GetAlertSummaryParams {
  id: string;
  dateStart?: string;
  numberOfExecutions?: number;
}

// The execute event is logged when the run ends, so the run starts at event.start
const getExecutionStart = (executionEvent?: IEvent): Date | undefined => {
  const start = executionEvent?.event?.start ?? executionEvent?.['@timestamp'];
  return start ? new Date(start) : undefined;
};

export async function getAlertSummary(
  context: RulesClientContext,
  { id, dateStart, numberOfExecutions }: GetAlertSummaryParams
): Promise<AlertSummary> {
  context.logger.debug(`getAlertSummary(): getting alert ${id}`);
  const rule = (await getRule(context, { id })) as SanitizedRuleWithLegacyId;

  await context.authorization.ensureAuthorized({
    ruleTypeId: rule.alertTypeId,
    consumer: rule.consumer,
    operation: ReadOperations.GetAlertSummary,
    entity: AlertingAuthorizationEntity.Rule,
  });

  const dateNow = new Date();
  const { schedule } = rule;
  const executionsLimit = numberOfExecutions ?? 60;
  // An rrule can run more than once per period, so its default window starts at the oldest
  // of the last executions, found below
  const defaultDateStart = isIntervalSchedule(schedule)
    ? new Date(dateNow.valueOf() - parseDuration(schedule.interval) * executionsLimit)
    : dateNow;
  let parsedDateStart = parseDate(dateStart, 'dateStart', defaultDateStart);
  const startsAtOldestExecution = !dateStart && !isIntervalSchedule(schedule);

  const eventLogClient = await context.getEventLogClient();
  const legacyIds = rule.legacyId !== null ? [rule.legacyId] : undefined;

  const findEvents = (start: Date) =>
    eventLogClient.findEventsBySavedObjectIds(
      RULE_SAVED_OBJECT_TYPE,
      [id],
      {
        page: 1,
        per_page: 10000,
        start: start.toISOString(),
        sort: [{ sort_field: '@timestamp', sort_order: 'desc' }],
        end: dateNow.toISOString(),
        // filter out execute-action event logs
        filter: 'NOT event.action: execute-action AND event.provider: alerting',
      },
      legacyIds
    );

  const findExecutionEvents = () =>
    eventLogClient.findEventsBySavedObjectIds(
      RULE_SAVED_OBJECT_TYPE,
      [id],
      {
        page: 1,
        per_page: executionsLimit,
        filter: 'event.provider: alerting AND event.action:execute',
        sort: [{ sort_field: '@timestamp', sort_order: 'desc' }],
        end: dateNow.toISOString(),
      },
      legacyIds
    );

  context.logger.debug(`getAlertSummary(): search the event log for rule ${id}`);
  let events: IEvent[];
  let executionEvents: IEvent[];

  try {
    if (startsAtOldestExecution) {
      executionEvents = (await findExecutionEvents()).data;
      parsedDateStart = getExecutionStart(executionEvents.at(-1)) ?? dateNow;
      events = (await findEvents(parsedDateStart)).data;
    } else {
      const [queryResults, executionResults] = await Promise.all([
        findEvents(parsedDateStart),
        findExecutionEvents(),
      ]);
      events = queryResults.data;
      executionEvents = executionResults.data;
    }
  } catch (err) {
    context.logger.debug(
      `rulesClient.getAlertSummary(): error searching event log for rule ${id}: ${err.message}`
    );
    events = [];
    executionEvents = [];
  }

  return alertSummaryFromEventLog({
    rule,
    events,
    executionEvents,
    dateStart: parsedDateStart.toISOString(),
    dateEnd: dateNow.toISOString(),
  });
}
