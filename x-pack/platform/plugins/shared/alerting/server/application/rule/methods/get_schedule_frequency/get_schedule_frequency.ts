/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { Schedule } from '@kbn/response-ops-scheduling-types';
import { isIntervalSchedule, isRruleSchedule } from '@kbn/response-ops-scheduling-types';
import { RULE_SAVED_OBJECT_TYPE } from '../../../../saved_objects';
import type { RulesClientContext } from '../../../../rules_client/types';
import type { RuleDomain } from '../../types';
import { convertDurationToFrequency } from '../../../../../common/parse_duration';
import type { GetScheduleFrequencyResult } from './types';
import { getSchemaFrequencyResultSchema } from './schema';
import { getRruleFrequency } from './get_rrule_frequency';

export interface SchedulesIntervalAggregationResult {
  schedule_intervals: {
    buckets: Array<{
      key: string;
      doc_count: number;
    }>;
  };
}

const convertIntervalToFrequency = (context: RulesClientContext, schedule: string) => {
  let scheduleFrequency = 0;

  try {
    // Normalize the interval (period) in terms of minutes
    scheduleFrequency = convertDurationToFrequency(schedule);
  } catch (e) {
    context.logger.warn(
      `Failed to parse rule schedule interval for schedule frequency calculation: ${e.message}`
    );
  }

  return scheduleFrequency;
};

const convertScheduleToFrequency = (context: RulesClientContext, schedule: Schedule) => {
  if (isIntervalSchedule(schedule)) {
    return convertIntervalToFrequency(context, schedule.interval);
  }
  if (isRruleSchedule(schedule)) {
    return getRruleFrequency(schedule.rrule);
  }
  return 0;
};

const RRULE_RULES_PER_PAGE = 1000;

// The rrule fields aren't mapped, so we can't aggregate them like the intervals: we load the
// schedules of the enabled rules without an interval and add up their frequencies instead
const getRruleSchedulesPerMinute = async (context: RulesClientContext) => {
  const finder = await context.internalSavedObjectsRepository.createPointInTimeFinder<
    Pick<RuleDomain, 'schedule'>
  >({
    type: RULE_SAVED_OBJECT_TYPE,
    filter: 'alert.attributes.enabled: true AND NOT alert.attributes.schedule.interval: *',
    namespaces: ['*'],
    fields: ['schedule'],
    perPage: RRULE_RULES_PER_PAGE,
  });

  let total = 0;
  try {
    for await (const response of finder.find()) {
      for (const { attributes } of response.saved_objects) {
        if (isRruleSchedule(attributes.schedule)) {
          total += getRruleFrequency(attributes.schedule.rrule);
        }
      }
    }
  } finally {
    await finder.close();
  }
  return total;
};

export const getScheduleFrequency = async (
  context: RulesClientContext
): Promise<GetScheduleFrequencyResult> => {
  const response = await context.internalSavedObjectsRepository.find<
    RuleDomain,
    SchedulesIntervalAggregationResult
  >({
    type: RULE_SAVED_OBJECT_TYPE,
    filter: 'alert.attributes.enabled: true',
    namespaces: ['*'],
    aggs: {
      schedule_intervals: {
        terms: {
          field: 'alert.attributes.schedule.interval',
        },
      },
    },
  });

  const buckets = response.aggregations?.schedule_intervals.buckets ?? [];

  const intervalSchedulesPerMinute = buckets.reduce((result, { key, doc_count: occurrence }) => {
    const scheduleFrequency = convertIntervalToFrequency(context, key);

    // Sum up all of the frequencies, since this is an aggregation.
    return result + scheduleFrequency * occurrence;
  }, 0);

  const totalScheduledPerMinute =
    intervalSchedulesPerMinute + (await getRruleSchedulesPerMinute(context));

  const result = {
    totalScheduledPerMinute,
    remainingSchedulesPerMinute: Math.max(
      context.maxScheduledPerMinute - totalScheduledPerMinute,
      0
    ),
  };

  try {
    getSchemaFrequencyResultSchema.validate(result);
  } catch (e) {
    context.logger.warn(`Error validating rule schedules per minute: ${e}`);
  }

  return result;
};

interface ValidateScheduleLimitParams {
  context: RulesClientContext;
  prevSchedule?: Schedule | Schedule[];
  updatedSchedule: Schedule | Schedule[];
}

export type ValidateScheduleLimitResult = { interval: number; intervalAvailable: number } | null;

const sumFrequencies = (context: RulesClientContext, schedules: Schedule | Schedule[]) =>
  (Array.isArray(schedules) ? schedules : [schedules]).reduce(
    (result, schedule) => result + convertScheduleToFrequency(context, schedule),
    0
  );

export const validateScheduleLimit = async (
  params: ValidateScheduleLimitParams
): Promise<ValidateScheduleLimitResult> => {
  const { context, prevSchedule = [], updatedSchedule = [] } = params;

  const prevSchedulePerMinute = sumFrequencies(context, prevSchedule);
  const updatedSchedulesPerMinute = sumFrequencies(context, updatedSchedule);

  const { remainingSchedulesPerMinute } = await getScheduleFrequency(context);

  // Compute the new remaining schedules per minute if we are editing rules.
  // So we add back the edited schedules, since we assume those are being edited.
  const computedRemainingSchedulesPerMinute = remainingSchedulesPerMinute + prevSchedulePerMinute;

  if (computedRemainingSchedulesPerMinute < updatedSchedulesPerMinute) {
    return {
      interval: updatedSchedulesPerMinute,
      intervalAvailable: remainingSchedulesPerMinute,
    };
  }

  return null;
};
