/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { DEFAULT_DSL_OPTIONS_LIST_STATE } from '@kbn/controls-constants';
import { getEscapedWildcardQuery, getSortType } from './options_list_suggestion_query_helpers';

describe('options list suggestion query helpers', () => {
  describe('getSortType', () => {
    test('falls back to the default sort when no sort is provided', () => {
      const { by, direction } = DEFAULT_DSL_OPTIONS_LIST_STATE.sort;
      expect(getSortType()).toEqual({ [by]: direction });
    });

    test.each([
      { by: '_key', direction: 'asc' },
      { by: '_key', direction: 'desc' },
      { by: '_count', direction: 'asc' },
      { by: '_count', direction: 'desc' },
    ] as const)('uses the provided sort: $by $direction', ({ by, direction }) => {
      expect(getSortType({ by, direction })).toEqual({ [by]: direction });
    });
  });

  describe('getEscapedWildcardQuery', () => {
    test('returns an empty string when no query is provided', () => {
      expect(getEscapedWildcardQuery()).toBe('');
    });

    test('does not change a query without wildcard characters', () => {
      expect(getEscapedWildcardQuery('growl')).toBe('growl');
    });

    test('escapes `*` and `?`', () => {
      expect(getEscapedWildcardQuery('gr*wl?')).toBe('gr\\*wl\\?');
    });
  });
});
