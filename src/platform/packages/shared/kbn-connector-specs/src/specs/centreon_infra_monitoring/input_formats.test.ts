/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { describeInputFormats } from '../../test/input_formats';
import { CentreonInfraMonitoring } from './centreon_infra_monitoring';

describeInputFormats(CentreonInfraMonitoring, [
  ...['startTime', 'endTime'].map((field) => ({
    field,
    accepts: ['2026-12-29T03:00:13Z', '2026-12-29T07:02:07+02:00'],
    // Centreon refuses milliseconds, a date without a time zone, and a date without a time.
    rejects: ['2026-12-29T05:02:07.123Z', '2026-12-29T05:02:07', '2026-12-30', 1798520527],
  })),
]);
