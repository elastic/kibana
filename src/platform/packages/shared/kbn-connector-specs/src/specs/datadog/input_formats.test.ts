/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { describeInputFormats } from '../../test/input_formats';
import { Datadog } from './datadog';

describeInputFormats(Datadog, [
  ...['start', 'end'].map((field) => ({
    field,
    actions: ['scheduleDowntime'],
    accepts: ['2026-01-31T09:00:00Z', '2026-01-31 09:00', '2026-01-31T09:00:00+01:00'],
    rejects: ['1706691600', '2026-01-31'],
  })),
]);
