/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isoDateTime } from '@kbn/zod/v4';

const isoDateTimeSchema = isoDateTime({ offset: true });

/** Whether a string is a valid ISO 8601 date and time, such as `2026-11-02T18:40:12.000Z`. */
export const isIsoDateTime = (value: string | undefined): value is string =>
  value !== undefined &&
  isoDateTimeSchema.safeParse(value).success &&
  !Number.isNaN(Date.parse(value));
