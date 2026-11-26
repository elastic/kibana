/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { useDeepEqualSelector } from '../../../common/hooks/use_selector';
import { inputsSelectors } from '../../../common/store/inputs';
import { toPresetRange, type TimeRange } from '../../components/home/queries/time_range';
import { useOverviewLayout } from './overview_parts';

/** The window the Overview reports on. */
export interface OverviewPeriod {
  /** Whole days the window spans; changes are measured against its first day. */
  days: number;
  /** Points of the daily trend. */
  trendPoints: number;
  /** The closest range the Needs attention queries know. */
  signalRange: TimeRange;
  /**
   * The window in words, to end a sentence with: "over the last 30 days", "today". Absent when the
   * panels keep their own fixed windows and wording.
   */
  phrase?: string;
}

/** v.0: a 30-day trend, everything else over the last 24 hours. */
const FIXED_PERIOD: OverviewPeriod = { days: 1, trendPoints: 30, signalRange: '24h' };

const DAY_MS = 24 * 3_600_000;
const MAX_DAYS = 90;

const UNIT: Record<string, string> = {
  s: 'second',
  m: 'minute',
  h: 'hour',
  d: 'day',
  w: 'week',
  M: 'month',
  y: 'year',
};
const NAMED: Record<string, string> = {
  'now/d': 'today',
  'now/w': 'this week',
  'now/M': 'this month',
  'now/y': 'this year',
};

const getPhrase = (fromStr?: string, toStr?: string) => {
  const last = /^now-(\d+)([smhdwMy])(\/[smhdwMy])?$/.exec(fromStr ?? '');
  if (last && toStr?.startsWith('now')) {
    const count = Number(last[1]);
    return `over the last ${count === 1 ? '' : `${count} `}${UNIT[last[2]]}${count === 1 ? '' : 's'}`;
  }
  if (fromStr && fromStr === toStr && NAMED[fromStr]) return NAMED[fromStr];
  return 'in the selected time range';
};

/**
 * The Security time range when the Overview follows it (the same range the All entities date
 * picker sets), else the panels' fixed windows.
 */
export const useOverviewPeriod = (): OverviewPeriod => {
  const { followTimeRange } = useOverviewLayout();
  const { from, to, fromStr, toStr } = useDeepEqualSelector(inputsSelectors.globalTimeRangeSelector);
  return useMemo(() => {
    if (!followTimeRange) return FIXED_PERIOD;
    const span = Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
    const days = Math.min(MAX_DAYS, Math.max(1, Number.isFinite(span) ? span : 1));
    return {
      days,
      trendPoints: days + 1,
      signalRange: toPresetRange(from, to),
      phrase: getPhrase(fromStr, toStr),
    };
  }, [followTimeRange, from, to, fromStr, toStr]);
};
