/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { attributeField } from './otel_data';

/**
 * The fraction of sessions EDOT Browser records, which it adds to the spans and logs of every
 * sampled session (`session.sampleRate`). A session is in or out as a whole and keeps its rate
 * until it rotates, so a count of sampled sessions stands for `1 / rate` times as many.
 */
export const SESSION_SAMPLING_RATE = 'session.sampling_rate';
export const SOURCE_SESSION_SAMPLING_RATE_FIELD = attributeField(SESSION_SAMPLING_RATE);

/** The column `sessionRateEval` defines, a rate from above 0 to 1. */
export const SESSION_RATE_COLUMN = 'session_rate';

/** The column `sessionWeightEval` defines, how many sessions each sampled document stands for. */
export const SESSION_WEIGHT_COLUMN = 'session_weight';

/**
 * The `EVAL` expression of a document's session rate: the one it reports, or 1 for a document
 * without one (an SDK that doesn't report it records every session) or with one outside of (0, 1].
 */
export const sessionRateEval = (field: string = SOURCE_SESSION_SAMPLING_RATE_FIELD): string => {
  const rate = `TO_DOUBLE(${field})`;
  return `${SESSION_RATE_COLUMN} = CASE(${rate} > 0 AND ${rate} <= 1, ${rate}, 1.0)`;
};

/**
 * The `EVAL` expression of how many documents each sampled one stands for (`1 / rate`, or 1 when
 * missing or outside `(0, 1]`): the same rule as `sessionRateEval` and `sessionWeightRuntimeMappings`.
 */
export const sessionWeightEval = (field: string = SOURCE_SESSION_SAMPLING_RATE_FIELD): string => {
  const rate = `TO_DOUBLE(${field})`;
  return `${SESSION_WEIGHT_COLUMN} = CASE(${rate} > 0 AND ${rate} <= 1, 1.0 / ${rate}, 1.0)`;
};

/**
 * A count over every session, from the counts per session rate: each stands for `1 / rate` times
 * as many. The Session Apdex and the shares built from weighted counts (such as error-free
 * sessions) are weighted too (`summaryWeightSum`). Percentiles, sample counts and the latency stay
 * those of the recorded sessions: sampling whole sessions at random doesn't skew them while the
 * rate is unrelated to the experience. Where a segment holds sessions of different rates, they pool
 * by how many were recorded, not by how many they stand for, so a rate that depends on the
 * experience (say, a release that records more of its slow sessions) would bias them.
 */
export const extrapolatedCount = <TRow extends { session_rate?: number }>(
  rows: readonly TRow[],
  count: (row: TRow) => number | undefined
): number =>
  Math.round(rows.reduce((total, row) => total + (count(row) ?? 0) / (row.session_rate ?? 1), 0));
