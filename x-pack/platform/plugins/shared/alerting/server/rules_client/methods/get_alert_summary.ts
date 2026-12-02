/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IEvent } from '@kbn/event-log-plugin/server';
import { Frequency } from '@kbn/rrule';
import type { Schedule } from '@kbn/response-ops-scheduling-types';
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

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

// Returns the longest expected time between two runs, used to size the default lookback window.
// For rrule schedules this is roughly one period of the rrule frequency.
const getMaxExecutionGapMs = (schedule: Schedule): number => {
  if (isIntervalSchedule(schedule)) {
    return parseDuration(schedule.interval);
  }
  const { rrule } = schedule;
  switch (rrule.freq) {
    case Frequency.HOURLY:
      return rrule.interval * HOUR_MS;
    case Frequency.DAILY:
      // A daily rrule limited to some weekdays can skip up to a week
      return rrule.interval * (rrule.byweekday?.length ? 7 : 1) * DAY_MS;
    case Frequency.WEEKLY:
      return rrule.interval * 7 * DAY_MS;
    case Frequency.MONTHLY:
      return rrule.interval * 31 * DAY_MS;
  }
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
  const durationMillis = getMaxExecutionGapMs(rule.schedule) * (numberOfExecutions ?? 60);
  const defaultDateStart = new Date(dateNow.valueOf() - durationMillis);
  const parsedDateStart = parseDate(dateStart, 'dateStart', defaultDateStart);

  const eventLogClient = await context.getEventLogClient();

  context.logger.debug(`getAlertSummary(): search the event log for rule ${id}`);
  let events: IEvent[];
  let executionEvents: IEvent[];

  try {
    const [queryResults, executionResults] = await Promise.all([
      eventLogClient.findEventsBySavedObjectIds(
        RULE_SAVED_OBJECT_TYPE,
        [id],
        {
          page: 1,
          per_page: 10000,
          start: parsedDateStart.toISOString(),
          sort: [{ sort_field: '@timestamp', sort_order: 'desc' }],
          end: dateNow.toISOString(),
          // filter out execute-action event logs
          filter: 'NOT event.action: execute-action AND event.provider: alerting',
        },
        rule.legacyId !== null ? [rule.legacyId] : undefined
      ),
      eventLogClient.findEventsBySavedObjectIds(
        RULE_SAVED_OBJECT_TYPE,
        [id],
        {
          page: 1,
          per_page: numberOfExecutions ?? 60,
          filter: 'event.provider: alerting AND event.action:execute',
          sort: [{ sort_field: '@timestamp', sort_order: 'desc' }],
          end: dateNow.toISOString(),
        },
        rule.legacyId !== null ? [rule.legacyId] : undefined
      ),
    ]);
    events = queryResults.data;
    executionEvents = executionResults.data;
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
