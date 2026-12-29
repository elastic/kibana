/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { describeInputFormats } from '../../test/input_formats';
import { EsetProtect } from './eset_protect';

describeInputFormats(EsetProtect, [
  ...[
    'deviceUuid',
    'deviceGroupUuid',
    'taskUuid',
    'executableUuid',
    'incidentUuid',
    'responseId',
  ].map((field) => ({
    field,
    // ESET says not to rely on the version digits of RFC 9562, so any digits are accepted.
    accepts: ['123e4567-e89b-12d3-a456-426614174000', '11111111-2222-3333-4444-555555555555'],
    rejects: ['DESKTOP-1', '11111111222233334444555555555555', ''],
  })),
  {
    field: 'expireTime',
    accepts: ['2026-12-28T12:00:00Z', '2026-12-28T12:00:00.123+01:00'],
    rejects: ['2026-12-28T12:00:00', '2026-12-28'],
  },
  {
    field: 'hash',
    accepts: [
      'c3499c2729730a7f807efb8676a92dcb6f8a3f8f',
      '50D858E0985ECC7F60418AAF0CC5AB587F42C2570A884095A9E8CCACD0F6545C',
    ],
    rejects: ['d41d8cd98f00b204e9800998ecf8427e', 'c3499c2729730a7f'],
  },
]);
