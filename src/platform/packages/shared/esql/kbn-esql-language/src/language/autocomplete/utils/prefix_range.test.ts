/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { attachReplacementRanges } from './prefix_range';
import {
  type ISuggestionItem,
  ReplacementRangeStrategyKind,
} from '../../../commands/registry/types';
import { getEsqlLexerTokens } from '../../../commands/definitions/utils/lexer_scope';

describe('attachReplacementRanges', () => {
  const makeSuggestion = (text: string, rangeToReplace?: { start: number; end: number }) =>
    ({
      text,
      label: text,
      kind: 'Variable' as const,
      sortText: text,
      ...(rangeToReplace ? { rangeToReplace } : {}),
    }) as ISuggestionItem;
  const attachRanges = (
    innerText: string,
    suggestions: ISuggestionItem[],
    options: Omit<Parameters<typeof attachReplacementRanges>[2], 'tokens'> = {}
  ) =>
    attachReplacementRanges(innerText, suggestions, {
      ...options,
      tokens: getEsqlLexerTokens(innerText),
    });

  it('attaches range to suggestions without rangeToReplace', () => {
    const suggestions = [makeSuggestion('data'), makeSuggestion('duration')];
    const result = attachRanges('FROM a | KEEP event.data.fi', suggestions);

    for (const suggestion of result) {
      expect(suggestion.rangeToReplace).toEqual({ start: 14, end: 27 });
    }
  });

  it('preserves existing rangeToReplace', () => {
    const explicitRange = { start: 5, end: 10 };
    const suggestions = [makeSuggestion('IS NOT NULL', explicitRange), makeSuggestion('data')];
    const result = attachRanges('FROM a | KEEP event.data.fi', suggestions);

    expect(result[0].rangeToReplace).toEqual(explicitRange);
    expect(result[1].rangeToReplace).toEqual({ start: 14, end: 27 });
  });

  it('returns empty array unchanged', () => {
    const result = attachRanges('FROM a | KEEP fi', []);
    expect(result).toEqual([]);
  });

  it('uses overlap range for multi-token operators like IS NOT NULL', () => {
    const suggestions = [makeSuggestion('IS NOT NULL'), makeSuggestion('IS NULL')];
    const result = attachRanges('FROM a | WHERE foo IS N', suggestions);

    expect(result[0].rangeToReplace).toEqual({ start: 19, end: 23 });
    expect(result[1].rangeToReplace).toEqual({ start: 19, end: 23 });
  });

  it('uses overlap range for NULLS FIRST when prefix matches', () => {
    const suggestions = [makeSuggestion('NULLS FIRST'), makeSuggestion('NULLS LAST')];
    const result = attachRanges('FROM a | SORT field NULLS F', suggestions);

    // NULLS FIRST overlaps with "NULLS F" at end of query
    expect(result[0].rangeToReplace).toEqual({ start: 20, end: 27 });
    // NULLS LAST has no overlap with "NULLS F", falls back to last-token range
    expect(result[1].rangeToReplace).toEqual({ start: 26, end: 27 });
  });

  it('does not use overlap range for single-token field suggestions', () => {
    const suggestions = [makeSuggestion('event.dataset'), makeSuggestion('tags')];
    const result = attachRanges(
      'FROM a | FUSE linear KEY BY agent.keyword, event.dat',
      suggestions
    );

    expect(result[0].rangeToReplace).toEqual({ start: 43, end: 52 });
    expect(result[1].rangeToReplace).toEqual({ start: 43, end: 52 });
  });

  it('falls back to prefix range when no overlap exists', () => {
    const suggestions = [makeSuggestion('field1')];
    const result = attachRanges('FROM a | WHERE x > ', suggestions);

    expect(result[0].rangeToReplace).toEqual({ start: 19, end: 19 });
  });

  it('resolves declarative scoped-prefix replacement centrally', () => {
    const suggestions = [
      {
        ...makeSuggestion('"inference_id": "$0"'),
        replacementRangeStrategy: {
          kind: ReplacementRangeStrategyKind.SCOPED_PREFIX,
          scopeText: '{ "',
        },
      },
    ];

    const result = attachRanges('ignored', suggestions);

    expect(result[0].rangeToReplace).toEqual({ start: 2, end: 3 });
  });

  it('resolves declarative quoted-value replacement centrally', () => {
    const scopeText = '{"param1": "';
    const suggestions = [
      {
        ...makeSuggestion('"value1"'),
        replacementRangeStrategy: {
          kind: ReplacementRangeStrategyKind.QUOTED_VALUE,
          scopeText,
        },
      },
    ];

    const result = attachRanges('ignored', suggestions);

    expect(result[0].rangeToReplace).toEqual({ start: 11, end: 13 });
  });

  it('does not extend the quoted-value range when the typed prefix is not quoted', () => {
    const scopeText = '{"param1": val';
    const suggestions = [
      {
        ...makeSuggestion('"value1"'),
        replacementRangeStrategy: {
          kind: ReplacementRangeStrategyKind.QUOTED_VALUE,
          scopeText,
        },
      },
    ];

    const result = attachRanges('ignored', suggestions);

    expect(result[0].rangeToReplace).toEqual({ start: 11, end: 14 });
  });

  it('extends declarative quoted-value replacement past the typed prefix', () => {
    const scopeText = 'FROM a | COMPLETION "prompt" WITH { "inference_id": "inf';
    const suggestions = [
      {
        ...makeSuggestion('"value1"'),
        replacementRangeStrategy: {
          kind: ReplacementRangeStrategyKind.QUOTED_VALUE,
          scopeText,
        },
      },
    ];

    const result = attachRanges('ignored', suggestions);

    expect(result[0].rangeToReplace).toEqual({ start: 52, end: 57 });
  });

  it('resolves declarative whole-scope replacement centrally', () => {
    const suggestions = [
      {
        ...makeSuggestion('value'),
        replacementRangeStrategy: {
          kind: ReplacementRangeStrategyKind.WHOLE_SCOPE,
          scopeText: 'typed value',
          startOffset: 5,
        },
      },
    ];

    const result = attachRanges('ignored', suggestions);

    expect(result[0].rangeToReplace).toEqual({ start: 5, end: 16 });
  });

  it('resolves declarative trailing-whitespace replacement centrally', () => {
    const suggestions: ISuggestionItem[] = [
      {
        ...makeSuggestion(', '),
        replacementRangeStrategy: {
          kind: ReplacementRangeStrategyKind.TRAILING_WHITESPACE,
        },
      },
    ];

    const result = attachRanges('FROM a | SORT field ', suggestions);

    expect(result[0].rangeToReplace).toEqual({ start: 19, end: 20 });
  });

  it('resolves declarative root-query replacement centrally', () => {
    const suggestions: ISuggestionItem[] = [
      {
        ...makeSuggestion('FROM kibana_sample_data_logs | LIMIT 10'),
        replacementRangeStrategy: {
          kind: ReplacementRangeStrategyKind.ROOT_QUERY,
        },
      },
    ];

    const result = attachRanges('FR', suggestions, {
      fullText: 'FROM kibana_sample_data_logs | STATS count = COUNT(*)',
      offset: 2,
    });

    expect(result[0].rangeToReplace).toEqual({ start: 0, end: 53 });
  });
});
