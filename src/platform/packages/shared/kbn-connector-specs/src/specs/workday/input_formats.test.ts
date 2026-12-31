/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { describeInputFormats } from '../../test/input_formats';
import { Workday } from './workday';

describeInputFormats(Workday, [
  {
    field: 'workerId',
    accepts: ['3aa5550b7fe348b98d7b5741afc65534', 'Employee_ID=21001', 'Contingent_Worker_ID=C-7'],
    rejects: ['wid-001', 'Employee_ID=21 001'],
  },
  {
    field: 'jobPostingId',
    accepts: ['c7d0b3e1a2f94e5d8b6a1f2e3d4c5b6a', 'Job_Posting_Anchor_ID=JP-1'],
    rejects: ['job-001'],
  },
  ...['effective', 'fromDate', 'toDate'].map((field) => ({
    field,
    accepts: ['2026-01-31'],
    rejects: ['2026-01-31T00:00:00Z', '31/01/2026'],
  })),
]);
