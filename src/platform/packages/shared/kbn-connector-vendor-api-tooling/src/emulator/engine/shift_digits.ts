/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * The string with its digits, read as one number, counted up by `by` in place, so that it keeps its
 * length, separators and letters (a uuid stays a uuid); undefined when it has no digits or the count
 * outgrows them.
 */
export const shiftDigits = (value: string, by: number): string | undefined => {
  const positions = [...value.matchAll(/\d/g)].map(({ index }) => index);
  if (positions.length === 0) {
    return undefined;
  }
  const digits = (BigInt(positions.map((position) => value[position]).join('')) + BigInt(by))
    .toString()
    .padStart(positions.length, '0');
  if (digits.length > positions.length) {
    return undefined;
  }
  const characters = value.split('');
  positions.forEach((position, digit) => {
    characters[position] = digits[digit];
  });
  return characters.join('');
};
