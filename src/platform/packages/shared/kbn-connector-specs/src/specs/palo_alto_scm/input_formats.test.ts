/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { describeInputFormats } from '../../test/input_formats';
import { PaloAltoScm } from './palo_alto_scm';

describeInputFormats(PaloAltoScm, [
  {
    field: 'folder',
    accepts: ['Shared', 'Mobile Users', 'Remote_Networks-2.0'],
    rejects: ['Shared/x', '../Shared', 'a'.repeat(65)],
  },
  {
    field: 'jobId',
    accepts: ['115', '12345678901234567890'],
    rejects: ['abc', '1/2', '../115'],
  },
]);
