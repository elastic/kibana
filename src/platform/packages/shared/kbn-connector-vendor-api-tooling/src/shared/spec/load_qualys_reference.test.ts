/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { loadQualysReference } from './load_qualys_reference';

const URL_BASE = 'https://docs.example.com/ref/';

const PAGES: Record<string, string> = {
  [`${URL_BASE}vm/list_vm_scans.htm`]: `<p class="para-url">GET/api/3.0/fo/scan/?action=list</p>
    <a href="scan_list_params.htm">Click here</a>`,
  [`${URL_BASE}vm/scan_list_params.htm`]: `<table><tr><th>Parameter</th><th>Required/Optional</th><th>Description</th></tr>
    <tr><td>scan_ref={value}</td><td>Optional</td><td>A scan.</td></tr></table>`,
};

const fetchText = jest.fn(async (url: string) => {
  const html = PAGES[url];
  if (html === undefined) {
    throw new Error(`unexpected ${url}`);
  }
  return html;
});

describe('loadQualysReference', () => {
  beforeEach(() => fetchText.mockClear());

  it('fetches the pages of the operations and the pages of parameters they link to', async () => {
    const document = await loadQualysReference({
      url: URL_BASE,
      pages: ['vm/list_vm_scans.htm'],
      fetchText,
    });

    expect(fetchText.mock.calls.map(([url]) => url).sort()).toEqual(Object.keys(PAGES).sort());
    expect(JSON.stringify(document['x-ms-paths' as keyof typeof document])).toContain('scan_ref');
  });

  it('does not follow a link to another origin or protocol', async () => {
    const pages: Record<string, string> = {
      ...PAGES,
      [`${URL_BASE}vm/list_vm_scans.htm`]: `<p class="para-url">GET/api/3.0/fo/scan/?action=list</p>
        <a href="https://evil.example.com/scan_list_params.htm">a</a>
        <a href="file:///etc/scan_list_params.htm">b</a>
        <a href="scan_list_params.htm">c</a>`,
    };
    const fetchPage = jest.fn(async (url: string) => {
      const html = pages[url];
      if (html === undefined) {
        throw new Error(`unexpected ${url}`);
      }
      return html;
    });

    await loadQualysReference({
      url: URL_BASE,
      pages: ['vm/list_vm_scans.htm'],
      fetchText: fetchPage,
    });

    expect(fetchPage.mock.calls.map(([url]) => url).sort()).toEqual(Object.keys(PAGES).sort());
  });

  it('fetches a page of parameters once when it is also a page of the source', async () => {
    await expect(
      loadQualysReference({
        url: URL_BASE,
        pages: ['vm/list_vm_scans.htm', 'vm/list_vm_scans.htm'],
        fetchText,
      })
    ).resolves.toBeDefined();

    expect(fetchText).toHaveBeenCalledTimes(2);
  });

  it('needs pages', async () => {
    await expect(
      loadQualysReference({ url: URL_BASE, pages: undefined, fetchText })
    ).rejects.toThrow('a qualys-reference-html source needs "pages"');
    await expect(loadQualysReference({ url: URL_BASE, pages: [], fetchText })).rejects.toThrow(
      'a qualys-reference-html source needs "pages"'
    );
  });

  it('fails for a page that documents no operation the converter knows, before fetching', async () => {
    await expect(
      loadQualysReference({ url: URL_BASE, pages: ['vm/unknown_page.htm'], fetchText })
    ).rejects.toThrow('unknown_page.htm documents no operation that QUALYS_OPERATIONS lists');

    expect(fetchText).not.toHaveBeenCalled();
  });
});
