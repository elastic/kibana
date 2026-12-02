/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { OTEL_OBSERVED_TIMESTAMP } from '../otel_data';
import { MOBILE_MAX_CRASH_DELAY_HOURS } from '../sessions';

// EDOT iOS sends a crash on the next launch with only its observed time set to the crash, so these
// are the only reads of `observed_timestamp`. Once its `@timestamp` is the crash time, as EDOT
// Android's is (https://github.com/elastic/rum-dev/issues/107), `CRASH_TIME` and
// `CRASH_TIME_WITH_SENT_LATE` are `@timestamp`, `SENT_LATE` is `false` and Discover lists every
// crash of its range.

/** An observed time older than this is unset, e.g. the zero an exporter can leave. */
export const MAX_OBSERVED_CRASH_AGE_DAYS = 30;

/** How long after `end` a range query still reads `@timestamp` for delayed EDOT iOS crash reports. */
export const CRASH_DELAY_MS = MOBILE_MAX_CRASH_DELAY_HOURS * 60 * 60 * 1000;

// Every date arithmetic here is on the observed time: `@timestamp` reads as `NULL` where no index
// maps it, which a user who can't read the logs gets, and `NULL - 24 hours` isn't a date.
const OBSERVED = `TO_DATETIME(${OTEL_OBSERVED_TIMESTAMP})`;

/**
 * When a crash happened: its observed time when sent at most `MOBILE_MAX_CRASH_DELAY_HOURS` later,
 * else `@timestamp`, as for a crash whose observed time is unset.
 */
export const CRASH_TIME = `LEAST(@timestamp, CASE(${OBSERVED} + ${MOBILE_MAX_CRASH_DELAY_HOURS} hours >= @timestamp, ${OBSERVED}, @timestamp))`;

/**
 * When a crash happened, the crashes sent late included: its observed time, else `@timestamp`, as
 * for a crash whose observed time is unset. For a group's history, which dates its first crash.
 */
export const CRASH_TIME_WITH_SENT_LATE = `LEAST(@timestamp, CASE(${OBSERVED} + ${MAX_OBSERVED_CRASH_AGE_DAYS} days >= @timestamp, ${OBSERVED}, @timestamp))`;

/**
 * A crash sent more than `MOBILE_MAX_CRASH_DELAY_HOURS` after it happened, which no crash count
 * has: its session's summary would be rebuilt from after its other events. `NULL` without an
 * observed time.
 */
export const SENT_LATE = `${OBSERVED} + ${MOBILE_MAX_CRASH_DELAY_HOURS} hours < @timestamp
  AND ${OBSERVED} + ${MAX_OBSERVED_CRASH_AGE_DAYS} days >= @timestamp`;

/**
 * The crashes in Discover's range. Its time field is the column first compared with `?_tstart`,
 * which it filters on its range before the query runs, so `@timestamp`: the only time every crash
 * has. A crash sent after the range, as EDOT iOS sends one on the next launch, is left out.
 */
export const inDiscoverRange = (crashTime: string): string =>
  `@timestamp >= ?_tstart AND @timestamp < ?_tend AND ${crashTime} >= ?_tstart`;
