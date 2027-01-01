/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { learnMarkdownUrlOf, loadLearnReference } from './load_learn_reference';

const FOLDER = 'https://learn.microsoft.com/en-us/defender-endpoint/api/';
const FENCE = '```';

const PAGES: Record<string, string> = {
  [`${FOLDER}get-machine-by-id?accept=text%2Fmarkdown`]: `# Get machine by ID API

## HTTP request

${FENCE}http
GET /api/machines/{id}
${FENCE}

## Response

If successful and device exists - 200 OK with the [machine](machine) entity in the body.
`,
  [`${FOLDER}machine?accept=text%2Fmarkdown`]: `# Machine resource type

| Property | Type | Description |
| --- | --- | --- |
| id | String | Identity. |
`,
};

const fetchText = jest.fn(async (url: string) => {
  const markdown = PAGES[url];
  if (markdown === undefined) {
    throw new Error(`unexpected ${url}`);
  }
  return markdown;
});

describe('loadLearnReference', () => {
  beforeEach(() => fetchText.mockClear());

  it('fetches the pages of the operations and the entity pages they use, as Markdown', async () => {
    const document = await loadLearnReference({
      url: FOLDER,
      pages: ['get-machine-by-id'],
      fetchText,
    });

    expect(fetchText.mock.calls.map(([url]) => url).sort()).toEqual(Object.keys(PAGES).sort());
    expect(Object.keys(document.paths as object)).toEqual(['/api/machines/{id}']);
    expect(document.components).toMatchObject({
      schemas: { Machine: { properties: { id: { type: 'string' } } } },
    });
  });

  it('asks for the Markdown of a page in its URL', () => {
    expect(learnMarkdownUrlOf(FOLDER, 'get-machines')).toBe(
      `${FOLDER}get-machines?accept=text%2Fmarkdown`
    );
  });

  it('needs pages', async () => {
    await expect(loadLearnReference({ url: FOLDER, pages: undefined, fetchText })).rejects.toThrow(
      'a learn-markdown source needs "pages"'
    );
  });

  it('fails for a page of no operation the reference lists, without fetching it', async () => {
    await expect(
      loadLearnReference({ url: FOLDER, pages: ['api-hello-world'], fetchText })
    ).rejects.toThrow('api-hello-world documents no operation that LEARN_REFERENCES lists');
    expect(fetchText).not.toHaveBeenCalled();
  });

  it('fails for a page outside the reference', async () => {
    await expect(
      loadLearnReference({
        url: FOLDER,
        pages: ['https://evil.example.com/get-machine-by-id'],
        fetchText,
      })
    ).rejects.toThrow('is not a page of the reference');
    expect(fetchText).not.toHaveBeenCalled();
  });
});
