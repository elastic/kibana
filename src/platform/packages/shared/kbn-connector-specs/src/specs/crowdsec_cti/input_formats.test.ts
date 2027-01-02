/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { describeInputFormats } from '../../test/input_formats';
import { CrowdSecCti } from './crowdsec_cti';

describeInputFormats(CrowdSecCti, [
  {
    field: 'ip',
    accepts: ['1.2.3.4', '2001:db8::1'],
    rejects: ['example.com', '1.2.3.0/24', '1.2.3.4 ', ''],
  },
  {
    field: 'since',
    accepts: ['30m', '1h', '3d'],
    rejects: ['2026-12-27T00:00:00Z', 'abc', '-1h', '24'],
  },
]);
