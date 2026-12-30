/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { loadTenableScReference } from './load_tenable_sc_reference';

const URL_BASE = 'https://docs.example.com/security-center/api/';

const PAGE = `<div id="main-content"><h3>/currentUser</h3><h5>Methods</h5>
  <div class="panel"><div class="panelHeader"><b>GET</b></div><div class="panelContent">
  <p>Gets the Current User.</p></div></div></div>`;

const fetchText = jest.fn(async (url: string) => {
  if (url !== `${URL_BASE}Current-User.htm`) {
    throw new Error(`unexpected ${url}`);
  }
  return PAGE;
});

describe('loadTenableScReference', () => {
  beforeEach(() => fetchText.mockClear());

  it('fetches each page once and converts it', async () => {
    const document = await loadTenableScReference({
      url: URL_BASE,
      pages: ['Current-User.htm', 'Current-User.htm'],
      fetchText,
    });

    expect(fetchText).toHaveBeenCalledTimes(1);
    expect(Object.keys(document.paths ?? {})).toEqual(['/currentUser']);
  });

  it('needs pages', async () => {
    await expect(
      loadTenableScReference({ url: URL_BASE, pages: undefined, fetchText })
    ).rejects.toThrow('a tenable-sc-html source needs "pages"');
    await expect(loadTenableScReference({ url: URL_BASE, pages: [], fetchText })).rejects.toThrow(
      'a tenable-sc-html source needs "pages"'
    );
  });

  it('fails for a page that documents no operation the converter knows, before fetching', async () => {
    await expect(
      loadTenableScReference({ url: URL_BASE, pages: ['Unknown.htm'], fetchText })
    ).rejects.toThrow('Unknown.htm documents no operation that TENABLE_SC_OPERATIONS lists');

    expect(fetchText).not.toHaveBeenCalled();
  });
});
