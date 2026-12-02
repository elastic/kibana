/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import { mobileDocuments } from '../../../common/mobile/documents';
import { RESULT_COLUMNS } from '../../../common/mobile/fields';
import { mobilePanelQuery, type MobilePanelFilters } from '../../../common/mobile/filters';
import {
  ANR_RATE_INTERVAL,
  HANG_DURATION_BINS,
  MIN_DAILY_ANR_RANGE_MS,
  MIN_DEVICE_USERS,
  withAnrRates,
  withDeviceAnrRates,
  withHangDurations,
  withHangRates,
  type AnrRateRow,
  type DeviceAnrRateRow,
  type HangDurationRow,
  type HangRateRow,
} from '../../../common/mobile/freezes';
import { OTEL_LOGS_INDEX } from '../../../common/otel_data';
import type { MobileAnrRatePoint, MobileFreezeRatesResponse } from '../../../common/types/mobile';
import { runEsql, timeFilter } from '../../lib/esql';

export interface GetMobileFreezeRatesParams {
  esClient: TracedElasticsearchClient;
  filters: MobilePanelFilters;
  start: number;
  end: number;
  environment?: string;
  /** The time zone of the daily ANR rates. */
  timeZone: string;
}

const shareOf = (part: number, total: number): number | null => (total > 0 ? part / total : null);

const toAnrRatePoint = (row: AnrRateRow): MobileAnrRatePoint => {
  const users = row[RESULT_COLUMNS.users];
  const anrUsers = row[RESULT_COLUMNS.anrUsers];
  return {
    timestamp: Date.parse(row[RESULT_COLUMNS.bucket] ?? ''),
    users,
    anrUsers,
    rate: shareOf(anrUsers, users),
  };
};

/** The Android ANR rate, daily or over the range, from the rows of `withAnrRates`. */
const toAnrRates = (
  rows: readonly AnrRateRow[],
  isDaily: boolean
): Omit<MobileFreezeRatesResponse['anr'], 'histogram'> => {
  if (!isDaily) {
    const [row] = rows;
    return {
      isDaily,
      points: [],
      rate: row ? shareOf(row[RESULT_COLUMNS.anrUsers], row[RESULT_COLUMNS.users]) : null,
    };
  }
  const points = rows.map(toAnrRatePoint).filter(({ users }) => users > 0);
  const rates = points.flatMap(({ rate }) => (rate === null ? [] : [rate]));
  return {
    isDaily,
    points,
    rate: rates.length > 0 ? rates.reduce((sum, rate) => sum + rate, 0) / rates.length : null,
  };
};

const toHangRates = (row: HangRateRow | undefined): MobileFreezeRatesResponse['hang'] => {
  const users = row?.[RESULT_COLUMNS.users] ?? 0;
  const sessions = row?.[RESULT_COLUMNS.sessions] ?? 0;
  return {
    users,
    sessions,
    userRate: shareOf(row?.[RESULT_COLUMNS.hangUsers] ?? 0, users),
    sessionRate: shareOf(row?.[RESULT_COLUMNS.hangSessions] ?? 0, sessions),
  };
};

const toDevice = (row: DeviceAnrRateRow): MobileFreezeRatesResponse['devices'][number] => {
  const users = row[RESULT_COLUMNS.users];
  const anrUsers = row[RESULT_COLUMNS.anrUsers];
  return {
    model: row[RESULT_COLUMNS.deviceModel],
    users,
    anrUsers,
    rate: users >= MIN_DEVICE_USERS ? anrUsers / users : null,
  };
};

/**
 * The freeze rates of an application: the Android user-perceived ANR rate and its device models,
 * the iOS shares of users and sessions with a hang, and how long the hangs lasted.
 */
export const getMobileFreezeRates = async ({
  esClient,
  filters,
  start,
  end,
  environment,
  timeZone,
}: GetMobileFreezeRatesParams): Promise<MobileFreezeRatesResponse> => {
  const isDaily = end - start >= MIN_DAILY_ANR_RANGE_MS;
  const documents = () => mobilePanelQuery(filters);
  const filter = timeFilter(start, end, environment);
  const [anrRows, hangRows, deviceRows, durationRows] = await Promise.all([
    runEsql<AnrRateRow>(
      esClient,
      'get_mobile_anr_rates',
      withAnrRates(documents(), isDaily),
      filter,
      timeZone
    ),
    runEsql<HangRateRow>(esClient, 'get_mobile_hang_rates', withHangRates(documents()), filter),
    runEsql<DeviceAnrRateRow>(
      esClient,
      'get_mobile_device_anr_rates',
      withDeviceAnrRates(documents()),
      filter
    ),
    runEsql<HangDurationRow>(
      esClient,
      'get_mobile_hang_durations',
      withHangDurations(mobilePanelQuery(filters, mobileDocuments({ indices: [OTEL_LOGS_INDEX] }))),
      filter
    ),
  ]);
  const hangsByBin = new Map<string, number>();
  const thresholds = new Set<number>();
  durationRows.forEach((row) => {
    const bin = row[RESULT_COLUMNS.durationBin];
    hangsByBin.set(bin, (hangsByBin.get(bin) ?? 0) + row[RESULT_COLUMNS.hangs]);
    const threshold = row[RESULT_COLUMNS.threshold];
    if (typeof threshold === 'number') {
      thresholds.add(threshold);
    }
  });
  return {
    anr: {
      ...toAnrRates(anrRows, isDaily),
      histogram: { interval: ANR_RATE_INTERVAL, start, end },
    },
    hang: toHangRates(hangRows[0]),
    devices: deviceRows.map(toDevice),
    hangDurations: HANG_DURATION_BINS.map(({ bin }) => ({ bin, hangs: hangsByBin.get(bin) ?? 0 })),
    hangThresholds: [...thresholds].sort((a, b) => a - b),
  };
};
