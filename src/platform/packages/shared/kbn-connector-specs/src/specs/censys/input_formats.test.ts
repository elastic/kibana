/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { describeInputFormats } from '../../test/input_formats';
import { CensysConnector } from './censys';

describeInputFormats(CensysConnector, [
  ...['scanId', 'jobId'].map((field) => ({
    field,
    accepts: ['3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b', '00000000-0000-0000-0000-000000000001'],
    rejects: ['scan-1'],
  })),
]);
