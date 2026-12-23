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
  return { text: text.slice(0, maxLength - marker.length) + marker, cut: true };
};
