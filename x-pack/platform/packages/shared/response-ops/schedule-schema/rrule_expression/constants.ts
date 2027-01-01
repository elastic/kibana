/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const RRULE_EXPRESSION_DESCRIPTION =
  'The recurrence rule, as an RFC 5545 `RRULE` value without the `RRULE:` prefix. For example `FREQ=WEEKLY;BYDAY=MO;BYHOUR=9;BYMINUTE=0`.';

export const RRULE_START_DESCRIPTION =
  'The date and time of the first run, in the `timezone` and in the `YYYY-MM-DDTHH:mm:ss` format. For example `2026-01-05T09:00:00`.';

export const RRULE_TIMEZONE_DESCRIPTION =
  'The IANA timezone the rule runs in. For example `Europe/Rome` or `UTC`.';

export const RRULE_START_FORMAT = 'YYYY-MM-DDTHH:mm:ss';
