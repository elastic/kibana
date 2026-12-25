/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  type ICommandContext,
  type ISuggestionItem,
  type ReplacementRangeStrategy,
  ReplacementRangeStrategyKind,
  SuggestionCategory,
} from '../../../commands/registry/types';
import { getOverlapRange } from '../../../commands/definitions/utils/query_text';
import type { EsqlLexerToken } from '../../../commands/definitions/utils/lexer_scope';
import { containsWhitespace, endsWithWhitespace } from '../../../commands/definitions/utils/regex';
import {
  computePrefixRange,
  computePrefixRangeFromTokens,
} from '../../../commands/definitions/utils/autocomplete/typed_prefix';

interface SuggestionRangeToReplace {
  start: number;
  end: number;
}

interface ScopedReplacementRangeOptions {
  /** Where the scoped fragment starts in the full query (defaults to 0). */
  startOffset?: number;
  /** Replace the whole scope instead of the active prefix. */
  replaceWholeScope?: boolean;
}

interface AttachReplacementRangesOptions {
  /** Lexer tokens for `innerText`. */
  tokens: EsqlLexerToken[];
  /** Command context used to look up existing columns and resolve column-match rules. */
  commandContext?: ICommandContext;
  /** Full query text — required when a suggestion declares a `ROOT_QUERY` strategy. */
  fullText?: string;
  /** Cursor offset into `fullText` — required alongside `fullText` for `ROOT_QUERY`. */
  offset?: number;
}

// =============================================
// Replacement Range Resolver
// =============================================

/** Attaches replacement ranges, preserveTypedPrefix and requiresExistingColumnMatch. */
export function attachReplacementRanges(
  innerText: string,
  suggestions: ISuggestionItem[],
  options: AttachReplacementRangesOptions
): ISuggestionItem[] {
  if (suggestions.length === 0) {
    return suggestions;
  }

  const { commandContext, fullText, offset, tokens } = options;
  const prefixResult = computePrefixRangeFromTokens(innerText, tokens);
  const { prefix, range } = prefixResult;
  const hasExistingColumnMatch = Boolean(prefix && commandContext?.columns.has(prefix));
  const prefixMatchesExistingColumn =
    hasExistingColumnMatch &&
    suggestions.some((suggestion) => suggestion.requiresExistingColumnMatch);

  return suggestions.flatMap((suggestion) => {
    const {
      requiresExistingColumnMatch,
      preserveTypedPrefix,
      rangeToReplace,
      replacementRangeStrategy,
      filterText,
    } = suggestion;

    if (requiresExistingColumnMatch && !hasExistingColumnMatch) {
      return [];
    }

    const isStructural =
      suggestion.category === SuggestionCategory.NEW_LINE ||
      suggestion.category === SuggestionCategory.PIPE;

    if (!isStructural && prefixMatchesExistingColumn && !requiresExistingColumnMatch) {
      return [];
    }

    const suggestionWithPreservedPrefix =
      preserveTypedPrefix && prefix
        ? {
            ...suggestion,
            text: prefix + suggestion.text,
            filterText: filterText || prefix,
          }
        : suggestion;

    const resolvedSuggestion = suggestionWithPreservedPrefix;

    if (rangeToReplace) {
      return [resolvedSuggestion];
    }

    if (replacementRangeStrategy) {
      const resolvedRangeToReplace = resolveReplacementRange(replacementRangeStrategy, innerText, {
        fullText,
        offset,
      });

      if (!resolvedRangeToReplace) {
        return [resolvedSuggestion];
      }

      return [
        {
          ...resolvedSuggestion,
          rangeToReplace: resolvedRangeToReplace,
        },
      ];
    }

    // getOverlapRange is only needed for suggestions whose internal whitespace is
    // part of the typed sequence, such as "IS NOT NULL" after "IS NO|". Using
    // trimEnd() keeps trailing formatting whitespace from routing otherwise-normal
    // suggestions through the overlap path.
    const overlapRange = containsWhitespace(suggestion.text.trimEnd())
      ? getOverlapRange(innerText, suggestion.text)
      : undefined;
    const effectiveRange = overlapRange ?? { start: range.start, end: range.end };

    return [
      {
        ...resolvedSuggestion,
        rangeToReplace: effectiveRange,
      },
    ];
  });
}

/** Computes a replacement range for a scoped fragment. */
function computeScopedReplacementRange(
  scopeText: string,
  options: ScopedReplacementRangeOptions = {}
): SuggestionRangeToReplace {
  const { startOffset = 0, replaceWholeScope = false } = options;
  const localRange = replaceWholeScope
    ? { start: 0, end: scopeText.length }
    : computePrefixRange(scopeText).range;

  return {
    start: startOffset + localRange.start,
    end: startOffset + localRange.end,
  };
}

/** Computes a replacement range for quoted map values. */
function computeQuotedValueReplacementRange(
  scopeText: string,
  options: ScopedReplacementRangeOptions = {}
): SuggestionRangeToReplace {
  const prefixResult = computePrefixRange(scopeText);
  const range = computeScopedReplacementRange(scopeText, options);
  const needsClosingQuoteReplacement = prefixResult.prefix.startsWith('"');

  return {
    start: range.start,
    end: range.end + (needsClosingQuoteReplacement ? 1 : 0),
  };
}

/** Replaces a trailing whitespace character before inserting punctuation. */
function computeTrailingWhitespaceReplacementRange(innerText: string): SuggestionRangeToReplace {
  return {
    start: endsWithWhitespace(innerText) ? innerText.length - 1 : innerText.length,
    end: innerText.length,
  };
}

/** Replaces an existing root query when accepting a root-level suggestion. */
function computeRootQueryReplacementRange(
  fullText: string,
  offset: number
): SuggestionRangeToReplace | undefined {
  const textBeforeCursor = fullText.substring(0, offset);
  const start = computePrefixRange(textBeforeCursor).range.start;
  const end = fullText.length;

  // Nothing after the cursor, nothing to replace.
  if (start === offset && end === offset) {
    return;
  }

  return { start, end };
}

/** Resolves a declarative replacement strategy into an offset range. */
function resolveReplacementRange(
  strategy: ReplacementRangeStrategy,
  innerText: string,
  cursor: { fullText?: string; offset?: number } = {}
): SuggestionRangeToReplace | undefined {
  switch (strategy.kind) {
    case ReplacementRangeStrategyKind.TRAILING_WHITESPACE:
      return computeTrailingWhitespaceReplacementRange(innerText);

    case ReplacementRangeStrategyKind.SCOPED_PREFIX:
      return computeScopedReplacementRange(strategy.scopeText, {
        startOffset: strategy.startOffset,
      });

    case ReplacementRangeStrategyKind.WHOLE_SCOPE:
      return computeScopedReplacementRange(strategy.scopeText, {
        startOffset: strategy.startOffset,
        replaceWholeScope: true,
      });

    case ReplacementRangeStrategyKind.QUOTED_VALUE:
      return computeQuotedValueReplacementRange(strategy.scopeText, {
        startOffset: strategy.startOffset,
      });

    case ReplacementRangeStrategyKind.ROOT_QUERY:
      if (cursor.fullText === undefined || cursor.offset === undefined) {
        return;
      }
      return computeRootQueryReplacementRange(cursor.fullText, cursor.offset);
  }
}
