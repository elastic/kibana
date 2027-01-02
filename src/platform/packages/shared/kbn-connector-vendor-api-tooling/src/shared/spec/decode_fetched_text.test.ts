/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { decodeFetchedText } from './decode_fetched_text';

describe('decodeFetchedText', () => {
  it('decodes UTF-8', () => {
    expect(decodeFetchedText(Buffer.from('{"a":"object’s — ü"}', 'utf8'))).toBe(
      '{"a":"object’s — ü"}'
    );
  });

  it('decodes a document that is not UTF-8 as Windows-1252', () => {
    // Check Point's apis.json writes a right single quote as 0x92 and an em dash as 0x97.
    const bytes = Uint8Array.from([0x22, 0x61, 0x92, 0x73, 0x20, 0x97, 0x20, 0xfc, 0x22]);
    expect(decodeFetchedText(bytes)).toBe('"a’s — ü"');
  });
});
