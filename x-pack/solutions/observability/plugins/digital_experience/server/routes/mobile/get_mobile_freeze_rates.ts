/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { mean, sortBy, uniq } from 'lodash';
import { RESULT_COLUMNS } from '../../../common/mobile/fields';
import {
  ANR_RATE_INTERVAL,
  HANG_DURATION_BINS,
  MIN_DAILY_ANR_RANGE_MS,
  MIN_DAY_USERS,
  MIN_RANGE_SESSIONS,
  MIN_RANGE_USERS,
  completeDaysOf,
  hangBinColumn,
  isCompleteDay,
  type AnrRateRow,
  type CompleteDays,
  type DeviceAnrRateRow,
  type HangDurationsRow,
  type HangRateRow,
} from '../../../common/mobile/freezes';
import { shareOf } from '../../../common/mobile/series';
import type {
  MobileAnrRatePoint,
  MobileDeviceAnrRate,
  MobileFreezeRatesResponse,
} from '../../../common/types/mobile';
import { runEsql } from '../../lib/esql';
import {
  getMobileFreezeReports,
  mobileAnrRatesQuery,
  mobileDeviceAnrRatesQuery,
  mobileHangDurationsQuery,
  mobileHangRatesQuery,
  mobileSummariesScopeQuery,
} from '../../lib/mobile/summary_queries';
import type { MobileSeriesSearch } from './mobile_params';

const toAnrRatePoint = (row: AnrRateRow): MobileAnrRatePoint => {
  const users = row[RESULT_COLUMNS.users];
  const anrUsers = row[RESULT_COLUMNS.anrUsers];
  return {
    timestamp: Date.parse(row[RESULT_COLUMNS.bucket] ?? ''),
    users,
    anrUsers,
    rate: shareOf(users, anrUsers),
  };
};

/** `share` of `total`, or `null` below `floor`: one freeze among a handful would read as a high rate. */
const flooredShareOf = (total: number, share: number, floor: number): number | null =>
  total >= floor ? shareOf(total, share) : null;

/**
 * The Android ANR rate, daily or over the range, from the rows of `mobileAnrRatesQuery`. The days
 * under `MIN_DAY_USERS` are left out, and only the `completeDays` count in the average; a range
 * under `MIN_RANGE_USERS` has none.
 */
const toAnrRates = (
  rows: readonly AnrRateRow[],
  { isDaily, completeDays }: { isDaily: boolean; completeDays: CompleteDays }
): Pick<MobileFreezeRatesResponse['anr'], 'hasUsers' | 'points' | 'rate'> => {
  const hasUsers = rows.some((row) => row[RESULT_COLUMNS.users] > 0);
  if (!isDaily) {
    const [row] = rows;
    return {
      hasUsers,
      points: [],
      rate: row
        ? flooredShareOf(row[RESULT_COLUMNS.users], row[RESULT_COLUMNS.anrUsers], MIN_RANGE_USERS)
        : null,
    };
  }
  const points = rows.map(toAnrRatePoint).filter(({ users }) => users >= MIN_DAY_USERS);
  const rates = points.flatMap(({ timestamp, rate }) =>
    rate !== null && isCompleteDay(timestamp, completeDays) ? [rate] : []
  );
  return { hasUsers, points, rate: rates.length > 0 ? mean(rates) : null };
};

const toHangRates = (
  row: HangRateRow | undefined
): Omit<MobileFreezeRatesResponse['hang'], 'isReported'> => {
  const users = row?.[RESULT_COLUMNS.users] ?? 0;
  const sessions = row?.[RESULT_COLUMNS.sessions] ?? 0;
  return {
    users,
    sessions,
    userRate: flooredShareOf(users, row?.[RESULT_COLUMNS.hangUsers] ?? 0, MIN_RANGE_USERS),
    sessionRate: flooredShareOf(
      sessions,
      row?.[RESULT_COLUMNS.hangSessions] ?? 0,
      MIN_RANGE_SESSIONS
    ),
  };
};

const toDeviceAnrRate =
  (isDaily: boolean) =>
  (row: DeviceAnrRateRow): MobileDeviceAnrRate => {
    const users = row[RESULT_COLUMNS.users];
    const anrUsers = row[RESULT_COLUMNS.anrUsers];
    const rangeRate = flooredShareOf(users, anrUsers, MIN_RANGE_USERS);
    return {
      model: row[RESULT_COLUMNS.deviceModel],
      users: Math.round(users),
      anrUsers: Math.round(anrUsers),
      rate: isDaily ? (row[RESULT_COLUMNS.rate] ?? null) : rangeRate,
    };
  };

/** The hangs per duration bin, and the thresholds reported, lowest first, from the row of `mobileHangDurationsQuery`. */
const toHangDurations = (
  row: HangDurationsRow | undefined
): Pick<MobileFreezeRatesResponse, 'hangDurations' | 'hangThresholds'> => ({
  hangDurations: HANG_DURATION_BINS.map((bin) => ({ bin, hangs: row?.[hangBinColumn(bin)] ?? 0 })),
  hangThresholds: sortBy(uniq([row?.[RESULT_COLUMNS.thresholds] ?? []].flat())),
});

/**
 * The freeze rates of an application from the mobile session summaries: the Android user-perceived
 * ANR rate, daily or over the range, and that of its device models with the most users; the iOS
 * shares of users and sessions with a hang, and how long the hangs lasted. A platform's rates are
 * left out while the application reports none of its freezes, as its SDK may not detect them.
 */
export const getMobileFreezeRates = async ({
  esClient,
  indices,
  filters,
  start,
  end,
  environment,
  timeZone,
}: MobileSeriesSearch): Promise<MobileFreezeRatesResponse> => {
  const isDaily = end - start >= MIN_DAILY_ANR_RANGE_MS;
  const completeDays = completeDaysOf(start, end, timeZone);
  const scope = (overlap: boolean) =>
    mobileSummariesScopeQuery({ ...filters, environment, start, end, overlap });
  // First, so a platform reporting none of its freezes skips its rate queries: the lookup is
  // cheap, the daily rates per device model aren't
  const reports = await getMobileFreezeReports({
    esClient,
    indices,
    serviceName: filters.serviceName,
    start,
    end,
    environment,
  });
  // Without ANR reports, a rate over the range only tells whether the platform has users
  const isDailyAnr = isDaily && reports.anr;
  const [anrRows, hangRows, deviceRows, durationRows] = await Promise.all([
    runEsql<AnrRateRow>(
      esClient,
      'get_mobile_anr_rates',
      mobileAnrRatesQuery(indices, isDailyAnr),
      scope(!isDailyAnr),
      timeZone
    ),
    // Even without hang reports, for the iOS users and sessions
    runEsql<HangRateRow>(
      esClient,
      'get_mobile_hang_rates',
      mobileHangRatesQuery(indices),
      scope(true)
    ),
    reports.anr
      ? runEsql<DeviceAnrRateRow>(
          esClient,
          'get_mobile_device_anr_rates',
          mobileDeviceAnrRatesQuery(indices, isDaily ? completeDays : undefined),
          scope(!isDaily),
          timeZone
        )
      : [],
    reports.hang
      ? runEsql<HangDurationsRow>(
          esClient,
          'get_mobile_hang_durations',
          mobileHangDurationsQuery(indices),
          scope(true)
        )
      : [],
  ]);
  const anr = toAnrRates(anrRows, { isDaily: isDailyAnr, completeDays });
  const hang = toHangRates(hangRows[0]);
  return {
    anr: {
      ...anr,
      isDaily,
      isReported: reports.anr,
      ...(reports.anr ? {} : { points: [], rate: null }),
      histogram: { interval: ANR_RATE_INTERVAL, start, end },
    },
    hang: {
      ...hang,
      isReported: reports.hang,
      ...(reports.hang ? {} : { userRate: null, sessionRate: null }),
    },
    devices: deviceRows.map(toDeviceAnrRate(isDaily)),
    ...toHangDurations(durationRows[0]),
  };
};
