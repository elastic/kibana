/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  escapeMarkdown,
  escapeMarkdownUrl,
  escapeTableCell,
  markdownCallout,
  markdownCode,
  markdownHeading,
  markdownLink,
  markdownTable,
  TONE_MARKERS,
} from './markdown';

describe('escapeMarkdown', () => {
  it('escapes what Markdown would read as syntax and drops line breaks', () => {
    expect(escapeMarkdown('*shop* [a](b) | c\nd')).toBe('\\*shop\\* \\[a\\]\\(b\\) \\| c d');
  });

  it('keeps intraword underscores, which are not emphasis', () => {
    expect(escapeMarkdown('checkout_web')).toBe('checkout_web');
    expect(escapeMarkdown('_shop_')).toBe('\\_shop\\_');
  });
});

describe('escapeTableCell', () => {
  it('escapes the column separator and backslashes, and keeps parentheses', () => {
    expect(escapeTableCell('Load time (p75) | a\\b\nc')).toBe('Load time (p75) \\| a\\\\b c');
  });
});

describe('markdownLink', () => {
  it('makes the URL safe for the link syntax', () => {
    expect(markdownLink('Open', 'http://host/a (1) b')).toBe('[Open](http://host/a%20%281%29%20b)');
    expect(escapeMarkdownUrl('(x)')).toBe('%28x%29');
  });
});

describe('markdownCode', () => {
  it('wraps text in a code span without what would end it or the table cell', () => {
    expect(markdownCode('/products/{slug}')).toBe('`/products/{slug}`');
    expect(markdownCode('/a`b|c\nd')).toBe('`/a b\\|c d`');
  });

  it('escapes a backslash first, so one before a pipe cannot escape the escape', () => {
    expect(markdownCode('a\\b')).toBe('`a\\\\b`');
    expect(markdownCode('a\\|b')).toBe('`a\\\\\\|b`');
  });
});

describe('markdownHeading', () => {
  it('writes the level, the marker and the text on one line', () => {
    expect(markdownHeading(2, 'Title')).toBe('## Title');
    expect(markdownHeading(3, 'Two\nlines', '📈')).toBe('### 📈 Two lines');
  });
});

describe('markdownCallout', () => {
  it('quotes the marker, the bold title and the details', () => {
    expect(markdownCallout({ marker: TONE_MARKERS.poor, title: 'Fails.', details: 'LCP.' })).toBe(
      '> 🔴 **Fails.** LCP.'
    );
  });
});

describe('markdownTable', () => {
  it('writes the headers, a separator and a row per entry', () => {
    expect(
      markdownTable(
        ['A', 'B'],
        [
          ['1', '2'],
          ['3', '4'],
        ]
      )
    ).toBe(['| A | B |', '| --- | --- |', '| 1 | 2 |', '| 3 | 4 |'].join('\n'));
  });
});
