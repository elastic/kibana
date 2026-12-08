/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Simple case mappings JavaScript cannot produce: its lowercase of `İ` is two characters, while
 * Java's one-character mapping, which Elasticsearch folds with, gives `i`.
 */
const SIMPLE_CASE_EXCEPTIONS: Readonly<Record<string, string>> = { '\u0130': 'i' };

/**
 * The other case of one character as a case-insensitive Elasticsearch query folds it: the
 * uppercase of a lowercase letter, otherwise the lowercase, and none when that mapping would take
 * more than one character.
 */
const otherCase = (char: string): string | undefined => {
  const exception = SIMPLE_CASE_EXCEPTIONS[char];
  if (exception != null) {
    return exception;
  }

  const lower = char.toLowerCase();
  const upper = char.toUpperCase();
  const other = lower === char && upper !== char ? upper : lower;

  return other !== char && [...other].length === 1 ? other : undefined;
};

/**
 * Whether `value` starts with `prefix`, ignoring case the way a `case_insensitive` prefix query
 * does: each character of the prefix matches itself or its other case. Lowercasing whole strings
 * would not match, since JavaScript lowercases by context and can expand a character.
 */
export const startsWithIgnoringCase = (value: string, prefix: string): boolean => {
  const valueChars = [...value];
  const prefixChars = [...prefix];

  return (
    prefixChars.length <= valueChars.length &&
    prefixChars.every(
      (char, index) => valueChars[index] === char || valueChars[index] === otherCase(char)
    )
  );
};
