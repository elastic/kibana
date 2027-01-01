/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { loadForescoutReference } from './load_forescout_reference';

const URL_BASE = 'https://docs.example.com/eyeextend-web-api-plugin/';

const PAGES: Record<string, string> = {
  'retrieve-indexs.htm': `<div id="mc-main-content"><h1>Retrieve an Index of Host Properties</h1>
    <p><code>https://{EM.IP}/api/hostfields</code></p>
    <pre>GET https://{EM.IP}/api/hostfields HTTP/1.1</pre>
    <pre>HTTP/1.1 200 OK
Content-Type: application/hal+json
{ "hostFields": [ { "name": "nat", "type": "boolean" } ] }</pre></div>`,
  'error-responses.htm': `<div id="mc-main-content"><table>
    <tr><th>URL</th><th>Use Case</th><th>Message</th><th>HTTP Code</th></tr>
    <tr><td>/api/hostfields</td><td>Error occurred while fetching host fields</td><td>Unable to retrieve host property information.</td><td>500</td></tr>
    </table></div>`,
};

const fetchText = jest.fn(async (url: string) => {
  const html = PAGES[url.slice(URL_BASE.length)];
  if (!url.startsWith(URL_BASE) || html === undefined) {
    throw new Error(`unexpected ${url}`);
  }
  return html;
});

describe('loadForescoutReference', () => {
  beforeEach(() => fetchText.mockClear());

  it('fetches each page once, with the error page, and converts them', async () => {
    const document = await loadForescoutReference({
      url: URL_BASE,
      pages: ['retrieve-indexs.htm', 'retrieve-indexs.htm'],
      fetchText,
    });

    expect(fetchText.mock.calls.map(([url]) => url).sort()).toEqual([
      `${URL_BASE}error-responses.htm`,
      `${URL_BASE}retrieve-indexs.htm`,
    ]);
    expect(Object.keys(document.paths ?? {})).toEqual(['/api/hostfields']);
  });

  it('takes the error page among the pages without fetching it twice', async () => {
    await loadForescoutReference({
      url: URL_BASE,
      pages: ['retrieve-indexs.htm', 'error-responses.htm'],
      fetchText,
    });

    expect(fetchText).toHaveBeenCalledTimes(2);
  });

  it('needs pages', async () => {
    await expect(
      loadForescoutReference({ url: URL_BASE, pages: undefined, fetchText })
    ).rejects.toThrow('a forescout-webapi-html source needs "pages"');
    await expect(loadForescoutReference({ url: URL_BASE, pages: [], fetchText })).rejects.toThrow(
      'a forescout-webapi-html source needs "pages"'
    );
  });

  it('fails for a page that documents no operation the converter knows, before fetching', async () => {
    await expect(
      loadForescoutReference({ url: URL_BASE, pages: ['about.htm'], fetchText })
    ).rejects.toThrow('about.htm documents no operation that FORESCOUT_OPERATIONS lists');

    expect(fetchText).not.toHaveBeenCalled();
  });
});
