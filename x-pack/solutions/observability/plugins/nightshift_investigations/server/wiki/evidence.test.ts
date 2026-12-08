/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_WIKI_EVIDENCE } from '../../common/wiki';
import { mergeEvidence, toEvidence } from './evidence';

describe('toEvidence', () => {
  it('keeps entries with a source and a label or a web link', () => {
    expect(
      toEvidence([
        {
          source: 'rootly',
          label: 'Rootly service: checkout',
          url: 'https://rootly.com/account/services',
        },
        { source: 'slack', label: 'A thread' },
        { source: 'rootly', url: 'http://example.com/a' },
      ])
    ).toEqual([
      {
        source: 'rootly',
        label: 'Rootly service: checkout',
        url: 'https://rootly.com/account/services',
      },
      { source: 'slack', label: 'A thread' },
      { source: 'rootly', url: 'http://example.com/a' },
    ]);
  });

  it('drops entries that cannot be shown safely', () => {
    expect(
      toEvidence([
        'text',
        null,
        { label: 'No source' },
        { source: 'bad source!', label: 'x' },
        { source: 'rootly' },
        { source: 'rootly', url: 'javascript:alert(1)' },
        { source: 'rootly', url: 'not a url' },
      ])
    ).toEqual([]);
  });

  it('drops an unsafe link but keeps the label', () => {
    expect(toEvidence([{ source: 'rootly', label: 'Team', url: 'javascript:alert(1)' }])).toEqual([
      { source: 'rootly', label: 'Team' },
    ]);
  });

  it('returns nothing for a value that is not a list', () => {
    expect(toEvidence(undefined)).toEqual([]);
    expect(toEvidence({ source: 'rootly', label: 'x' })).toEqual([]);
  });
});

describe('mergeEvidence', () => {
  it('keeps what is stored when a write brings none', () => {
    const stored = [{ source: 'rootly', label: 'A', url: 'https://a.example/x' }];
    expect(mergeEvidence(stored, undefined)).toEqual(stored);
    expect(mergeEvidence(stored, [])).toEqual(stored);
  });

  it('replaces an entry for the same source and link, so the newer label wins', () => {
    expect(
      mergeEvidence(
        [{ source: 'rootly', label: 'Old', url: 'https://a.example/x' }],
        [{ source: 'rootly', label: 'New', url: 'https://a.example/x' }]
      )
    ).toEqual([{ source: 'rootly', label: 'New', url: 'https://a.example/x' }]);
  });

  it('keeps entries from different sources for one link, and label-only entries apart', () => {
    expect(
      mergeEvidence(
        [{ source: 'rootly', label: 'A', url: 'https://a.example/x' }],
        [
          { source: 'github', label: 'B', url: 'https://a.example/x' },
          { source: 'slack', label: 'Thread one' },
          { source: 'slack', label: 'Thread two' },
        ]
      )
    ).toHaveLength(4);
  });

  it('keeps the newest entries when over the cap', () => {
    const many = Array.from({ length: MAX_WIKI_EVIDENCE + 5 }, (_, index) => ({
      source: 'rootly',
      label: `Entry ${index}`,
      url: `https://a.example/${index}`,
    }));
    const merged = mergeEvidence(undefined, many);
    expect(merged).toHaveLength(MAX_WIKI_EVIDENCE);
    expect(merged[merged.length - 1].label).toBe(`Entry ${MAX_WIKI_EVIDENCE + 4}`);
  });
});
