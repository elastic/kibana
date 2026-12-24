/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ESQLLocation } from '@elastic/esql/types';

/** Maps inclusive parser locations from code points to UTF-16 when the offsets differ. */
export function createEditorLocationMapper(
  text: string
): ((location: ESQLLocation) => ESQLLocation) | undefined {
  if (!/[\u{10000}-\u{10ffff}]/u.test(text)) return;

  const offsets = [0];
  let offset = 0;
  for (const character of text) {
    offset += character.length;
    offsets.push(offset);
  }

  return ({ min, max }) => ({
    min: offsets[min] ?? min,
    max: (offsets[max + 1] ?? max + 1) - 1,
  });
}
