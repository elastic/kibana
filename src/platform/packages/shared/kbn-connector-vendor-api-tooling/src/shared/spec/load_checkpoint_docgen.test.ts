/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { readFileSync } from 'fs';
import path from 'path';
import { decodeFetchedText } from './decode_fetched_text';
import { examplesUrlOf, loadCheckPointDocgen } from './load_checkpoint_docgen';

const FOLDER = 'https://sc1.checkpoint.com/documents/latest/APIs/data/v2.2.1/dynamic/';
const fixture = (file: string): string =>
  readFileSync(path.join(__dirname, '../convert/checkpoint_docgen/__fixtures__', file), 'utf8');

// Check Point serves apis.json in Windows-1252, without a charset.
const toWindows1252 = (text: string): Buffer =>
  Buffer.from(text.replace(/\u2019/g, '\x92').replace(/\u2014/g, '\x97'), 'latin1');

describe('loadCheckPointDocgen', () => {
  it('reads examples.json from the folder of apis.json', () => {
    expect(examplesUrlOf(`${FOLDER}apis.json`)).toBe(`${FOLDER}examples.json`);
    expect(() => examplesUrlOf(`${FOLDER}examples.json`)).toThrow(/apis\.json/);
  });

  it('fetches both files and converts them, with apis.json decoded from Windows-1252', async () => {
    const served: Record<string, Buffer> = {
      [`${FOLDER}apis.json`]: toWindows1252(fixture('apis.json')),
      [`${FOLDER}examples.json`]: Buffer.from(fixture('examples.json'), 'utf8'),
    };
    const fetchText = jest.fn(async (url: string) => {
      const bytes = served[url];
      if (bytes === undefined) {
        throw new Error(`unexpected ${url}`);
      }
      return decodeFetchedText(bytes);
    });

    const document = await loadCheckPointDocgen({ url: `${FOLDER}apis.json`, fetchText });

    expect(fetchText.mock.calls.map(([url]) => url).sort()).toEqual(Object.keys(served).sort());
    expect(document.paths).toMatchObject({
      '/web_api/add-host': {
        post: {
          summary: 'Create new object. The object’s name must be unique — see show-objects.',
        },
      },
    });
  });
});
