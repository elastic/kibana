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
import { microsoftGraphDeploymentsHtml } from './microsoft_graph_deployments_html';

const PAGE = fs.readFileSync(
  path.join(__dirname, '../__fixtures__/microsoft_graph_deployments.html'),
  'utf8'
);

describe('microsoft-graph-deployments-html', () => {
  it('names the Graph host of each national cloud', () => {
    expect(microsoftGraphDeploymentsHtml(PAGE)).toEqual({
      hosts: [
        { key: 'global', host: 'graph.microsoft.com' },
        { key: 'usGovL4', host: 'graph.microsoft.us' },
        { key: 'usGovL5', host: 'dod-graph.microsoft.us' },
        { key: 'china', host: 'microsoftgraph.chinacloudapi.cn' },
      ],
    });
  });

  it('reports a page without the table', () => {
    expect(
      microsoftGraphDeploymentsHtml('<html><table><tr><th>Name</th></tr></table></html>')
    ).toEqual({
      error: 'No table with a "Microsoft Graph" column and rows was found on the page.',
    });
  });
});
