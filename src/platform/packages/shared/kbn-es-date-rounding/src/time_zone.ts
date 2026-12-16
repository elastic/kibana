/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import moment from 'moment-timezone';

export type IanaTimeZone = string & { readonly __ianaTimeZone: unique symbol };

// Value of the `dateFormat:tz` advanced setting that means the browser's time zone.
const BROWSER_TIME_ZONE_SETTING = 'Browser';
const MINUTE_MS = 6e4;
// java.time.ZoneOffset, which Elasticsearch uses for these ids, rejects offsets beyond 18 hours.
const MAX_OFFSET_MS = 18 * 60 * MINUTE_MS;
const FIXED_OFFSET = /^(?:UTC|GMT|UT)?([+-])(\d{1,2})(?::?(\d{2}))?$/;

/**
 * Offset in milliseconds of a fixed UTC offset id that Elasticsearch accepts as a `time_zone`, such
 * as `+05:30`, `-0800`, `+5`, `UTC+01:00` or `Z`. Returns `undefined` for any other id.
 */
export const fixedOffsetMs = (id: string): number | undefined => {
  if (id === 'Z') {
    return 0;
  }
  const parsed = FIXED_OFFSET.exec(id);
  if (!parsed) {
    return undefined;
  }
  const [, sign, hours, minutes = '0'] = parsed;
  if (Number(minutes) >= 60) {
    return undefined;
  }
  const offsetMs = (Number(hours) * 60 + Number(minutes)) * MINUTE_MS;
  if (offsetMs > MAX_OFFSET_MS) {
    return undefined;
  }
  return sign === '-' && offsetMs > 0 ? -offsetMs : offsetMs;
};

/**
 * Brand a known IANA zone id, or a fixed UTC offset such as `+05:30` that Elasticsearch also accepts.
 * @throws {Error} If `id` is empty, `Browser`, or neither a known IANA zone nor a fixed offset.
 */
export const ianaTimeZone = (id: string): IanaTimeZone => {
  if (
    id === '' ||
    id === BROWSER_TIME_ZONE_SETTING ||
    (moment.tz.zone(id) == null && fixedOffsetMs(id) == null)
  ) {
    throw new Error(`Invalid IANA time zone: ${id}`);
  }
  return id as IanaTimeZone;
};

/** Parse an untrusted zone id. Kibana's `Browser` sentinel becomes the local zone. Empty and unknown ids become UTC. */
export const ianaTimeZoneOrUtc = (id: string | undefined): IanaTimeZone => {
  const candidate = id === BROWSER_TIME_ZONE_SETTING ? moment.tz.guess() : id;
  try {
    return ianaTimeZone(candidate ?? 'UTC');
  } catch {
    return ianaTimeZone('UTC');
  }
};
