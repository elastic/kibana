/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DiscoverSessionAttributes } from '@kbn/saved-search-plugin/server';
import { countChangedLineBlocks, hasContentChanged } from './utils';

const withTab = (extra: object): DiscoverSessionAttributes =>
  ({ title: 'Title', tabs: [{ id: 'tab', attributes: { columns: [], ...extra } }] }) as never;

describe('hasContentChanged', () => {
  it('ignores the history sequence', () => {
    expect(
      hasContentChanged(
        { attributes: { ...withTab({}), historySequence: 3 }, references: [] },
        { attributes: withTab({}), references: [] }
      )
    ).toBe(false);
  });

  it('treats undefined values like missing keys, as storage drops them', () => {
    expect(
      hasContentChanged(
        { attributes: withTab({}), references: [] },
        { attributes: withTab({ timeRange: undefined }), references: [] }
      )
    ).toBe(false);
  });

  it('treats keys such as toString as data instead of calling them', () => {
    const grid = (width: number) => withTab({ grid: { columns: { toString: { width } } } });

    expect(
      hasContentChanged(
        { attributes: grid(100), references: [] },
        { attributes: grid(100), references: [] }
      )
    ).toBe(false);
    expect(
      hasContentChanged(
        { attributes: grid(100), references: [] },
        { attributes: grid(200), references: [] }
      )
    ).toBe(true);
  });

  it('detects changed attributes and references', () => {
    const base = { attributes: withTab({}), references: [] };

    expect(hasContentChanged(base, { ...base, attributes: withTab({ columns: ['a'] }) })).toBe(
      true
    );
    expect(
      hasContentChanged(base, { ...base, references: [{ id: 'x', name: 'n', type: 'tag' }] })
    ).toBe(true);
  });
});

describe('countChangedLineBlocks', () => {
  it('returns 0 for identical snapshots', () => {
    expect(countChangedLineBlocks({ a: 1, b: 2 }, { a: 1, b: 2 })).toBe(0);
  });

  it('counts adjacent changed lines as one block', () => {
    expect(countChangedLineBlocks({ a: 1, b: 2, c: 3 }, { a: 9, b: 9, c: 3 })).toBe(1);
  });

  it('counts changes separated by unchanged lines separately', () => {
    expect(countChangedLineBlocks({ a: 1, b: 2, c: 3 }, { a: 9, b: 2, c: 9 })).toBe(2);
  });
});
