/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Ends a text that was cut, so a cut text is never read as a complete one. */
export const CUT_MARKER = '…';

const isHighSurrogate = (unit: string | undefined): boolean =>
  unit !== undefined && unit >= '\uD800' && unit <= '\uDBFF';

/**
 * A text of at most `maxLength` characters is returned as it is; a longer one becomes its first
 * `maxLength - 1` characters and the {@link CUT_MARKER}, so the result never exceeds the cap. The cut
 * does not leave half of a character that takes two UTF-16 units.
 */
export const cutText = (text: string, maxLength: number): string => {
  if (text.length <= maxLength) return text;
  const kept = text.slice(0, Math.max(maxLength - 1, 0));
  return `${isHighSurrogate(kept.at(-1)) ? kept.slice(0, -1) : kept}${CUT_MARKER}`;
};
