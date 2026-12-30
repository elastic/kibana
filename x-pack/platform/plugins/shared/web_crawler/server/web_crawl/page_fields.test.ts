/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  MAX_INDEXED_HEADINGS,
  MAX_INDEXED_LINKS,
  collectIndexedLinks,
  extractHeadings,
} from './page_fields';

describe('extractHeadings', () => {
  it('reads the headings of every level, without their markers', () => {
    expect(
      extractHeadings('# Title\n\nSome text\n\n## Section one ##\n### Deep\ttab\n#hashtag\n#\n')
    ).toEqual(['Title', 'Section one', 'Deep\ttab']);
  });

  it('leaves out the comments of code blocks', () => {
    expect(
      extractHeadings(
        '# Install\n```sh\n# not a heading\nnpm install\n```\n~~~\n# nor this\n~~~\n## Use'
      )
    ).toEqual(['Install', 'Use']);
  });

  it('stops at the limit', () => {
    const markdown = Array.from({ length: 40 }, (_, position) => `## Heading ${position}`).join(
      '\n'
    );

    expect(extractHeadings(markdown)).toHaveLength(MAX_INDEXED_HEADINGS);
  });

  it('returns nothing for a page without headings', () => {
    expect(extractHeadings('Just text\nwith # in it')).toEqual([]);
  });
});

describe('collectIndexedLinks', () => {
  const PAGE_URL = 'https://example.com/docs/intro';

  it('makes the links absolute, to any site, and keeps each once', () => {
    expect(
      collectIndexedLinks(
        ['/a', 'guide#top', 'guide', 'https://other.com/b', 'mailto:someone@example.com'],
        PAGE_URL
      )
    ).toEqual(['https://example.com/a', 'https://example.com/docs/guide', 'https://other.com/b']);
  });

  it('stops at the limit without reading the rest', () => {
    let readCount = 0;
    const targets = (function* () {
      for (let position = 0; position < 100; position++) {
        readCount++;
        yield `/page-${position}`;
      }
    })();

    expect(collectIndexedLinks(targets, PAGE_URL)).toHaveLength(MAX_INDEXED_LINKS);
    expect(readCount).toBe(MAX_INDEXED_LINKS + 1);
  });
});
