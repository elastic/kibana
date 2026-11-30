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
// Android's is (https://github.com/elastic/rum-dev/issues/107), `CRASH_TIME` is `@timestamp`,
// `SENT_LATE` is `false` and Discover's time field is `@timestamp`.

/** An observed time older than this is unset, e.g. the zero an exporter can leave. */
const MAX_OBSERVED_CRASH_AGE_DAYS = 30;

const OBSERVED = `TO_DATETIME(${OTEL_OBSERVED_TIMESTAMP})`;

/**
 * When a crash happened: its observed time when sent at most `MOBILE_MAX_CRASH_DELAY_HOURS` later,
 * else `@timestamp`, as for a crash whose observed time is unset.
 */
// The arithmetic is on the observed time: `@timestamp` reads as `NULL` where no index maps it.
export const CRASH_TIME = `LEAST(@timestamp, CASE(${OBSERVED} + ${MOBILE_MAX_CRASH_DELAY_HOURS} hours >= @timestamp, ${OBSERVED}, @timestamp))`;

/**
 * A crash sent more than `MOBILE_MAX_CRASH_DELAY_HOURS` after it happened, which no crash count
 * has: its session's summary would be rebuilt from after its other events. `NULL` without an
 * observed time.
 */
export const SENT_LATE = `${OBSERVED} < @timestamp - ${MOBILE_MAX_CRASH_DELAY_HOURS} hours
  AND ${OBSERVED} + ${MAX_OBSERVED_CRASH_AGE_DAYS} days >= @timestamp`;

/**
 * The crashes in Discover's range, whose time field is the column first compared with `?_tstart`:
 * the observed time, while `@timestamp` can be the next launch's. A crash whose `crashTime` is
 * `@timestamp` matches by it, and `@timestamp` reaches as far past the range as a crash is sent.
 */
export const inDiscoverRange = (crashTime: string): string =>
  `(${OTEL_OBSERVED_TIMESTAMP} >= ?_tstart AND ${OTEL_OBSERVED_TIMESTAMP} < ?_tend OR ${crashTime} == @timestamp)
  AND @timestamp >= ?_tstart
  AND @timestamp < TO_DATETIME(?_tend) + ${MOBILE_MAX_CRASH_DELAY_HOURS} hours
  AND ${crashTime} >= ?_tstart AND ${crashTime} < ?_tend`;
