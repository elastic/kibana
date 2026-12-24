/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Cuts the text to `maxLength` UTF-16 code units, including the optional truncation suffix. */
export const cutText = (
  text: string,
  maxLength: number,
  suffix = ''
): { text: string; cut: boolean } => {
  if (text.length <= maxLength) return { text, cut: false };
  const marker = suffix.slice(0, maxLength);
  let end = maxLength - marker.length;
  const last = text.charCodeAt(end - 1);
  // A high surrogate kept without its pair is not a character.
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return { text: text.slice(0, end) + marker, cut: true };
};
