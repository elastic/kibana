/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { describeInputFormats } from '../../test/input_formats';
import { Vmray } from './vmray';

describeInputFormats(Vmray, [
  {
    field: 'hash',
    accepts: [
      'd41d8cd98f00b204e9800998ecf8427e',
      'DA39A3EE5E6B4B0D3255BFEF95601890AFD80709',
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    ],
    rejects: ['d41d8cd98f00b204e9800998ecf8427', 'g41d8cd98f00b204e9800998ecf8427e', ''],
  },
  {
    field: 'fileContent',
    accepts: ['TVqQAAMAAAAEAAAA//8AALgAAAA=', 'QUJD'],
    rejects: ['QUJ', 'QU JD', 'TVqQ-_8=', ''],
  },
  {
    field: 'url',
    accepts: ['https://example.com/login', 'http://203.0.113.7/payload.exe'],
    rejects: ['example.com/login', 'ftp://example.com/file'],
  },
]);
