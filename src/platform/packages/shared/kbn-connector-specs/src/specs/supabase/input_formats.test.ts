/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { describeInputFormats } from '../../test/input_formats';
import { Supabase } from './supabase';

describeInputFormats(Supabase, [
  {
    field: 'projectId',
    accepts: ['abcdefghijklmnopqrst', 'zyxwvutsrqponmlkjihg'],
    rejects: [
      'ABCDEFGHIJKLMNOPQRST',
      'abcdefghijklmnopqrs',
      'https://abcdefghijklmnopqrst.supabase.co',
    ],
  },
  {
    field: 'functionSlug',
    accepts: ['send-email', 'hello_world2'],
    rejects: ['send/email', 'send email', ''],
  },
  ...['timestampStart', 'timestampEnd'].map((field) => ({
    field,
    accepts: ['2026-12-01T08:00:00Z', '2026-12-01T08:00:00.123+01:00'],
    rejects: ['2026-12-01T08:00:00', '2026-12-01'],
  })),
]);
