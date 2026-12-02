/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { shareOf } from '../../../common/mobile/crash_rate';
import { RESULT_COLUMNS } from '../../../common/mobile/fields';
import { mobilePanelQuery } from '../../../common/mobile/filters';
import {
  ANR_RATE_INTERVAL,
  MIN_DAILY_ANR_RANGE_MS,
  withAnrRates,
  type AnrRateRow,
} from '../../../common/mobile/freezes';
import type { MobileAnrRatePoint, MobileFreezeRatesResponse } from '../../../common/types/mobile';
import { runEsql, timeFilter } from '../../lib/esql';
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
      rate: row ? shareOf(row[RESULT_COLUMNS.users], row[RESULT_COLUMNS.anrUsers]) : null,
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

/** The freeze rates of an application: the Android user-perceived ANR rate, daily or over the range. */
export const getMobileFreezeRates = async ({
  esClient,
  filters,
  start,
  end,
  environment,
  timeZone,
}: MobileSeriesSearch): Promise<MobileFreezeRatesResponse> => {
  const isDaily = end - start >= MIN_DAILY_ANR_RANGE_MS;
  const anrRows = await runEsql<AnrRateRow>(
    esClient,
    'get_mobile_anr_rates',
    withAnrRates(mobilePanelQuery(filters), isDaily),
    timeFilter(start, end, environment),
    timeZone
  );
  return {
    anr: {
      ...toAnrRates(anrRows, isDaily),
      histogram: { interval: ANR_RATE_INTERVAL, start, end },
    },
  };
};
