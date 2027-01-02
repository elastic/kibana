/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { errorMessage } from '../../../emulator/schema/error_message';
import { parseJson } from './infer_schema';

// The examples are typed by hand: a comma or a colon is sometimes missing, and \`...\` stands for more.
const repairedJson = (text: string): string =>
  text
    .replace(/,?[ \t]*\.\.\.[ \t]*(,?)(?=[ \t]*\n|$)/g, '$1')
    .replace(/("(?:[^"\\]|\\.)*"|[\]}]|\d|true|false|null)([ \t]*\n\s*)(["{[])/g, '$1,$2$3')
    .replace(/("[A-Za-z_]\w*")\s*(?=[{[])/g, '$1 : ')
    .replace(/,(\s*[}\]])/g, '$1');

/**
 * What of an example that still isn't JSON (a bracket missing in the middle) comes before the
 * mistake, closed at the point where it went wrong.
 */
const salvagedJson = (text: string): unknown => {
  let failure: number | undefined;
  try {
    JSON.parse(text);
  } catch (error) {
    failure = Number(/position (\d+)/.exec(errorMessage(error))?.[1]);
  }
  if (failure === undefined || Number.isNaN(failure)) {
    return undefined;
  }
  const kept = text
    .slice(0, failure)
    .replace(/[\s,]+$/, '')
    .replace(/([{,])\s*"[^"]*"\s*:?$/, '$1')
    .replace(/,$/, '');
  const open: string[] = [];
  let quoted = false;
  for (let index = 0; index < kept.length; index += 1) {
    const character = kept[index];
    if (quoted) {
      if (character === '\\') index += 1;
      else if (character === '"') quoted = false;
    } else if (character === '"') {
      quoted = true;
    } else if (character === '{' || character === '[') {
      open.push(character === '{' ? '}' : ']');
    } else if (character === '}' || character === ']') {
      open.pop();
    }
  }
  return quoted ? undefined : parseJson(kept + open.reverse().join(''));
};

/**
 * The JSON objects in the text, which are the examples a page gives of an answer, repaired where
 * they were typed by hand.
 */
export const jsonObjectsIn = (text: string): unknown[] => {
  const found: unknown[] = [];
  let depth = 0;
  let start = 0;
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === '\\') index += 1;
      else if (character === '"') quoted = false;
    } else if (character === '"' && depth > 0) {
      quoted = true;
    } else if (character === '{') {
      if (depth === 0) start = index;
      depth += 1;
    } else if (character === '}' && depth > 0) {
      depth -= 1;
      if (depth === 0) {
        const example = text.slice(start, index + 1);
        const repaired = repairedJson(example);
        const parsed = parseJson(example) ?? parseJson(repaired) ?? salvagedJson(repaired);
        if (parsed !== undefined) found.push(parsed);
      }
    }
  }
  if (depth > 0) {
    // A bracket missing in the example leaves its object open to the end of the text.
    const parsed = salvagedJson(repairedJson(text.slice(start)));
    if (parsed !== undefined) found.push(parsed);
  }
  return found;
};
