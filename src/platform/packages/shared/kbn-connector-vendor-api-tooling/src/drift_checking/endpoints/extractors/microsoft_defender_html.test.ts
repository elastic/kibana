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
import { microsoftDefenderHtml } from './microsoft_defender_html';

const PAGE = fs.readFileSync(
  path.join(__dirname, '../__fixtures__/microsoft_defender_supported_apis.html'),
  'utf8'
);

describe('microsoft-defender-html', () => {
  it('reads the global host and each regional host once', () => {
    const result = microsoftDefenderHtml(PAGE);
    if ('error' in result) throw new Error(result.error);
    expect(result.hosts.map(({ key, host }) => `${key} ${host}`)).toEqual([
      'commercial api.security.microsoft.com',
      'commercial-us us.api.security.microsoft.com',
      'commercial-eu eu.api.security.microsoft.com',
      'commercial-uk uk.api.security.microsoft.com',
      'commercial-au au.api.security.microsoft.com',
      'commercial-swa swa.api.security.microsoft.com',
      'commercial-ina ina.api.security.microsoft.com',
      'commercial-aea aea.api.security.microsoft.com',
    ]);
  });

  it('reports a page without a Defender host', () => {
    expect(microsoftDefenderHtml('<html>nothing</html>')).toEqual({
      error: 'No api.security.microsoft.com host was found on the page.',
    });
  });
});
