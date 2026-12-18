/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { legacyObjectId } from '.';

describe('legacyObjectId', () => {
  // Captured with object-hash 3.0.0 before removal. Never regenerate from the replacement.
  const shared = { a: 3 };
  const examples: Array<[object | string, string]> = [
    ['{"field-💥":{"type":"keyword"}}', 'a32bae650013ea79c2b81c5366afb49a191ec6a8'],
    [{}, '323217f643c3e3f1fe7532e72ac01bb0748c97be'],
    [{ type: 'foo', id: 'abc' }, '910cb5db72d1c708d2f8f0fb832149aa43f96329'],
    [['a', 1, undefined, null, false, '💥'], '23badc88b628aac7dfa295ca504e2a91a5bcf301'],
    [
      [{ key: 'user.name', value: [null, 'alice'] }, 'rule', 'default'],
      'ee4cc935dc568e70fd3c2c89ff25bf7247b3728f',
    ],
    [
      { nested: { value: [1, 2, true, null] }, field: 'example' },
      '81327c00c3a85c0ee2ed4eaeb0a6d481150dbdb3',
    ],
    [[{ a: 1 }, { b: 2 }], '6cc2b8bcbd0a40dbee489c02baa97346e399be11'],
    [[shared, shared], 'ade3fe4b56ee2f0ee420f40d361c38fa65615eaa'],
    [[new Date(0), BigInt(500)], '4d10f1b69d85fc4e8bf88e156e7d1907386341de'],
    [Object.assign(Object.create(null), { a: 42 }), '5c8c748243db619b40059860cf938dfc1a72d1de'],
    [
      JSON.parse('{"__proto__":"data","constructor":42,"prototype":null}'),
      '72d3c460e113cbf6c6d23eff2ee08a7c553dd820',
    ],
  ];

  it.each(examples)('preserves the ID for %p', (input, expected) => {
    expect(legacyObjectId(input)).toBe(expected);
  });

  it('preserves the ID of a deeply nested record without using the call stack', () => {
    let input: object = {};
    for (let i = 0; i < 3000; i++) {
      input = { child: input };
    }
    expect(legacyObjectId(input)).toBe('3edefe2b0d7eac09234b0020b7aa805f6599a902');
  });

  it('preserves circular references', () => {
    const input: { self?: object } = {};
    input.self = input;
    expect(legacyObjectId(input)).toBe('8ed0a145dd6acc37d40fd0728d2372abed72db37');
  });

  it('rejects custom prototypes without invoking their inherited accessor', () => {
    const prototype = Object.defineProperty(Object.create(null), '__proto__', {
      get() {
        throw new Error('Unexpected prototype access');
      },
    });
    expect(() => legacyObjectId(Object.create(prototype))).toThrow(TypeError);
  });

  it('rejects own accessors without reading them', () => {
    const get = jest.fn();
    const input = Object.defineProperty({}, 'field', { get, enumerable: true });
    expect(() => legacyObjectId(input)).toThrow(TypeError);
    expect(get).not.toHaveBeenCalled();
  });

  it('does not silently encode unsupported collections as empty records', () => {
    expect(() => legacyObjectId({ nested: new Map() })).toThrow(TypeError);
  });
});
