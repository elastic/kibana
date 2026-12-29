/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const CHARS_PER_TOKEN = 4;

/**
 * Estimates tokens before rounding: ASCII code units count as a quarter token and non-ASCII code
 * units count as a whole token, since scripts such as CJK and emoji tokenize denser than English.
 */
export const estimateUnroundedTextTokens = (text: string): number => {
  let ascii = 0;
  let wide = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) < 128) {
      ascii++;
    } else {
      wide++;
    }
  }
  return ascii / CHARS_PER_TOKEN + wide;
};

export const estimateTextTokens = (text: string): number =>
  Math.ceil(estimateUnroundedTextTokens(text));
