/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import fs from 'fs';
import path from 'path';
import { datadogSites } from './datadog_sites';

const fixture = fs.readFileSync(path.join(__dirname, '../__fixtures__/datadog_sites.yaml'), 'utf8');

describe('datadog-sites', () => {
  it('reads each site once, with its api host', () => {
    expect(datadogSites(fixture)).toEqual({
      hosts: [
        { key: 'datadoghq.com', host: 'api.datadoghq.com' },
        { key: 'us3.datadoghq.com', host: 'api.us3.datadoghq.com' },
        { key: 'datadoghq.eu', host: 'api.datadoghq.eu' },
      ],
    });
  });

  it('reports a document without sites', () => {
    expect(datadogSites('servers:\n  - url: https://api.datadoghq.com')).toEqual({
      error: 'The document lists no `site` variable values.',
    });
  });
});
