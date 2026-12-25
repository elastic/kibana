/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getEsqlLexerTokens, isVisibleToken, type EsqlLexerToken } from '../lexer_scope';
import { findFirstNonWhitespaceIndex, isOnlyWhitespace, startsWithWordChar } from '../regex';

interface LexerToken {
  text: string;
  start: number;
  stop: number;
}

type PrefixClassification = 'token-based' | 'compound-prefix' | 'fallback-required';

export interface PrefixResult {
  prefix: string;
  range: { start: number; end: number };
  classification: PrefixClassification;
}

/**
 * Standalone prefix resolver for callers that only have text.
 * The final suggestion range path passes prepared tokens to attachReplacementRanges
 * so it does not re-lex the same innerText.
 */
export function computePrefixRange(query: string): PrefixResult {
  return computePrefixRangeFromTokens(query, getEsqlLexerTokens(query));
}

/** Same as {@link computePrefixRange}, for callers that already lexed `query`. */
export function computePrefixRangeFromTokens(
  query: string,
  tokens: EsqlLexerToken[]
): PrefixResult {
  const visibleTokens = getVisibleLexerTokens(tokens);

  if (visibleTokens.length === 0) {
    return createEmptyPrefixResult(query, 'fallback-required');
  }

  const lastToken = visibleTokens[visibleTokens.length - 1];
  const lastTokenEnd = lastToken.stop + 1;

  // "WHERE x IS N" → the lexer tokenizes up to "IS", leaving " N" as unrecognized text (gap = 2)
  const gap = query.length - lastTokenEnd;

  // the user is typing something the lexer can't parse yet (e.g. a partial keyword like "N" for "NOT NULL")
  if (gap > 0) {
    return getPrefixResultFromUnparsedTrailingText(query, lastTokenEnd);
  }

  // Structural delimiters like ( ) , . = are not valid prefixes — cursor is in an empty position
  if (!startsWithWordChar(lastToken.text[0])) {
    return getPrefixResultAfterDelimiter(query, visibleTokens);
  }

  return getPrefixResultFromLastToken(query, visibleTokens, lastToken, lastTokenEnd);
}

/** Extracts visible (channel 0) tokens, reusing the defensive lexer reader. */
function getVisibleLexerTokens(tokens: EsqlLexerToken[]): LexerToken[] {
  return tokens
    .filter((token) => isVisibleToken(token) && token.text)
    .map(({ text, start, stop }) => ({ text: text ?? '', start, stop }));
}

/** Range of non-whitespace text after the last recognized token (fallback case). */
function getTrailingNonWhitespaceRange(
  query: string,
  startOffset: number
): { start: number; end: number } {
  const trailingText = query.substring(startOffset);
  const nonWhitespaceOffset = findFirstNonWhitespaceIndex(trailingText);
  const rangeStart = nonWhitespaceOffset >= 0 ? startOffset + nonWhitespaceOffset : query.length;

  return {
    start: rangeStart,
    end: query.length,
  };
}

/** Builds an empty-prefix result anchored at the current cursor position. */
function createEmptyPrefixResult(
  query: string,
  classification: PrefixClassification
): PrefixResult {
  return {
    prefix: '',
    range: { start: query.length, end: query.length },
    classification,
  };
}

/** Uses the lexer gap to recover partially typed text the lexer could not tokenize yet. */
function getPrefixResultFromUnparsedTrailingText(
  query: string,
  lastTokenEnd: number
): PrefixResult {
  const textAfterLastToken = query.substring(lastTokenEnd);

  if (isOnlyWhitespace(textAfterLastToken)) {
    return createEmptyPrefixResult(query, 'token-based');
  }

  const range = getTrailingNonWhitespaceRange(query, lastTokenEnd);

  return {
    prefix: query.substring(range.start, range.end),
    range,
    classification: 'fallback-required',
  };
}

/** Handles positions after delimiters, including a trailing dot that continues a field path. */
function getPrefixResultAfterDelimiter(query: string, tokens: LexerToken[]): PrefixResult {
  const trailingDotPrefix = getTrailingDotFieldPrefix(query, tokens);

  if (trailingDotPrefix) {
    return {
      ...trailingDotPrefix,
      classification: 'compound-prefix',
    };
  }

  return createEmptyPrefixResult(query, 'token-based');
}

/** Resolves a normal token prefix, expanding it if it belongs to a dotted field chain. */
function getPrefixResultFromLastToken(
  query: string,
  tokens: LexerToken[],
  lastToken: LexerToken,
  lastTokenEnd: number
): PrefixResult {
  const compoundStart = walkBackDotChain(tokens, tokens.length - 1, lastToken.start);

  if (compoundStart < lastToken.start) {
    return {
      prefix: query.substring(compoundStart, lastTokenEnd),
      range: { start: compoundStart, end: lastTokenEnd },
      classification: 'compound-prefix',
    };
  }

  return {
    prefix: lastToken.text,
    range: { start: lastToken.start, end: lastTokenEnd },
    classification: 'token-based',
  };
}

/** Extends a trailing dot into a dotted field prefix (e.g. event.data.). */
function getTrailingDotFieldPrefix(query: string, tokens: LexerToken[]) {
  if (tokens.length < 2) {
    return;
  }

  const dotToken = tokens[tokens.length - 1];

  if (dotToken.text !== '.') {
    return;
  }

  const previousToken = tokens[tokens.length - 2];

  if (
    previousToken.stop + 1 !== dotToken.start ||
    (!startsWithWordChar(previousToken.text[0]) && !previousToken.text.startsWith('`'))
  ) {
    return;
  }

  const compoundStart = walkBackDotChain(tokens, tokens.length - 2, previousToken.start);
  const range = { start: compoundStart, end: dotToken.stop + 1 };

  return {
    prefix: query.substring(range.start, range.end),
    range,
  };
}

/** Walks backwards through adjacent dot-separated tokens (e.g. event.data.field). */
function walkBackDotChain(tokens: LexerToken[], startIdx: number, compoundStart: number): number {
  let tokenIdx = startIdx;
  let result = compoundStart;

  while (tokenIdx >= 2) {
    const dotCandidate = tokens[tokenIdx - 1];
    const identCandidate = tokens[tokenIdx - 2];

    const isAdjacentDot =
      dotCandidate.text === '.' &&
      dotCandidate.stop + 1 === tokens[tokenIdx].start &&
      identCandidate.stop + 1 === dotCandidate.start;

    if (!isAdjacentDot) {
      break;
    }

    result = identCandidate.start;
    tokenIdx -= 2;
  }

  return result;
}
