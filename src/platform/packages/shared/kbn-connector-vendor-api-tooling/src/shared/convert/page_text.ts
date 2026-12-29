/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AnyNode, Cheerio } from 'cheerio';

/** A page's text on one line. `\s` matches the no-break spaces pages use too. */
export const onOneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** An element's text on one line. */
export const textOf = (element: Cheerio<AnyNode>): string => onOneLine(element.text());

/** The value of a JSON example, or `undefined` for one that isn't valid JSON. */
export const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};
