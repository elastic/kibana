/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { describeInputFormats } from '../../test/input_formats';
import { SentinelOne } from './sentinelone';

describeInputFormats(SentinelOne, [
  ...['publishedDateGte', 'validUntil'].map((field) => ({
    field,
    accepts: ['2026-01-31T00:00:00Z', '2026-01-31T00:00:00+01:00'],
    rejects: ['2026-01-31T00:00:00', '2026-01-31'],
  })),
]);
