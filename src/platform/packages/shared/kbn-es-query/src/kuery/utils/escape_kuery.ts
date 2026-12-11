/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { flow } from 'lodash';

/**
 * Escapes backslashes and double-quotes. (Useful when putting a string in quotes to use as a value
 * in a KQL expression. See the QuotedCharacter rule in kuery.peg.)
 */
export function escapeQuotes(str: string) {
  return str.replace(/[\\"]/g, '\\$&');
}

/**
 * Escapes a Kuery node value to ensure that special characters, operators, and whitespace do not result in a parsing error or unintended
 * behavior when using the value as an argument for the `buildNode` function.
 */
export const escapeKuery = flow(escapeSpecialCharacters, escapeAndOr, escapeNot, escapeWhitespace);

// See the SpecialCharacter rule in kuery.peg
function escapeSpecialCharacters(str: string) {
  return str.replace(/[\\():<>"*]/g, '\\$&'); // $& means the whole matched string
}

// See the Keyword rule in kuery.peg
function escapeAndOr(str: string) {
  return str.replace(/(\s+)(and|or)(\s+)/gi, '$1\\$2$3');
}

// Only a standalone "not" (also a whole value of "not", which would meet the next operator) is treated as an operator. A plain `\not` would be read as the `\n` newline
// escape followed by "ot", and a backslash is literal inside quotes, so the "n" is escaped as a unicode sequence, which decodes in both places.
export function escapeNot(str: string) {
  return str.replace(/(?<=^|\s)n(?=ot(?:\s|$))/gi, (n) => (n === 'n' ? '\\u006e' : '\\u004e'));
}

// See the Space rule in kuery.peg
function escapeWhitespace(str: string) {
  return (
    str
      .replace(/\t/g, '\\t')
      .replace(/\r/g, '\\r')
      // ANTLR reads \nother as an escaped "not" followed by "her".
      .replace(/\n(?=ot)/gi, '\\u000a')
      .replace(/\n/g, '\\n')
  );
}
