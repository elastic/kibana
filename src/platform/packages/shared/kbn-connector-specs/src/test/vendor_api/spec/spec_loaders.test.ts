/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createSpecLoadersOnce } from './spec_loaders';

const SPEC_URL = 'https://specs.example.com/openapi.yaml';
const SPEC = `
openapi: 3.0.3
info: { title: Example, version: '1.0' }
paths:
  /items:
    get:
      responses:
        '200': { description: ok }
`;

describe('createSpecLoadersOnce', () => {
  it('loads a spec once, and hands out a copy of it on every use', async () => {
    const fetchText = jest.fn(async () => SPEC);
    const loaders = createSpecLoadersOnce();

    const first = await loaders.vendor(SPEC_URL, fetchText);
    const second = await loaders.vendor(SPEC_URL, fetchText);

    expect(fetchText).toHaveBeenCalledTimes(1);
    expect(second).toEqual(first);
    expect(second.document).not.toBe(first.document);
    delete first.document.paths;
    expect((await loaders.vendor(SPEC_URL, fetchText)).document.paths).toBeDefined();
  });

  // Drift names the manifest's format and recording doesn't, for formats told from the document
  it('loads a spec once whether or not its format is named, when the document tells it', async () => {
    const fetchText = jest.fn(async () => SPEC);
    const loaders = createSpecLoadersOnce();

    await loaders.vendor(SPEC_URL, fetchText);
    await loaders.vendor(SPEC_URL, fetchText, { format: 'openapi' });

    expect(fetchText).toHaveBeenCalledTimes(1);
  });

  it('loads a spec again when it is read another way', async () => {
    const fetchText = jest.fn(async () => SPEC);
    const loaders = createSpecLoadersOnce();

    await loaders.vendor(SPEC_URL, fetchText);
    // A Markdown reference reads the URL as an index of pages, whatever comes of it here
    await loaders.vendor(SPEC_URL, fetchText, { format: 'brave-markdown' }).catch(() => undefined);

    expect(fetchText).toHaveBeenCalledTimes(2);
  });

  it('keeps a failed load, so a spec that does not load is not fetched again', async () => {
    const fetchText = jest.fn(async () => {
      throw new Error('404 Not Found');
    });
    const loaders = createSpecLoadersOnce();

    await expect(loaders.vendor(SPEC_URL, fetchText)).rejects.toThrow('404 Not Found');
    await expect(loaders.vendor(SPEC_URL, fetchText)).rejects.toThrow('404 Not Found');
    expect(fetchText).toHaveBeenCalledTimes(1);
  });
});
