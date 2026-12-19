/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createHash, type Hash } from 'crypto';
import { isPlainObject } from 'lodash';

const writeString = (hash: Hash, value: string) => {
  hash.update(`string:${value.length}:`).update(value);
};

// Yield each child before writing the next separator. The caller keeps the traversal
// stack on the heap instead of recursing or building one large serialized string.
function* children(hash: Hash, value: object): Generator<unknown> {
  if (Array.isArray(value)) {
    hash.update(`array:${value.length}:`);
    for (let i = 0; i < value.length; i++) {
      if (Object.hasOwn(value, i)) yield value[i];
    }
    return;
  }

  if (!isPlainObject(value)) {
    throw new TypeError('Expected a plain record, array or date for a legacy ID');
  }

  // The old format includes three metadata fields before the sorted own fields.
  // Reproduce the metadata without looking up inherited properties or invoking getters.
  const isBase = value === Object.prototype;
  const hasPrototype = Object.getPrototypeOf(value) !== null;
  const keys = isBase ? [] : Object.keys(value).sort();
  hash.update(`object:${keys.length + 3}:`);
  for (const key of ['prototype', '__proto__', 'constructor', ...keys]) {
    writeString(hash, key);
    hash.update(':');
    const descriptor = !isBase && Object.getOwnPropertyDescriptor(value, key);
    if (descriptor) {
      if (!('value' in descriptor)) throw new TypeError('Expected a data property for a legacy ID');
      yield descriptor.value;
    } else if (key === '__proto__' && (isBase || hasPrototype)) {
      yield isBase ? null : Object.prototype;
    } else if (key === 'constructor' && (isBase || hasPrototype)) {
      yield Object;
    } else {
      yield undefined;
    }
    hash.update(',');
  }
}

/** Reproduces existing object-hash v3 IDs for plain data only, never for new IDs or security decisions. */
export const legacyObjectId = (input: object | string): string => {
  const hash = createHash('sha1');
  const seen = new Map<object, number>();
  const stack: Array<Iterator<unknown>> = [[input].values()];

  while (stack.length > 0) {
    const current = stack[stack.length - 1].next();
    if (current.done) {
      stack.pop();
      continue;
    }
    const { value } = current;
    if (value === null) hash.update('Null');
    else if (value === undefined) hash.update('Undefined');
    else if (typeof value === 'string') writeString(hash, value);
    else if (typeof value === 'boolean') hash.update(`bool:${value}`);
    else if (typeof value === 'number' || typeof value === 'bigint')
      hash.update(`${typeof value}:${value}`);
    else if (typeof value === 'object' || value === Object) {
      // Constructor names precede even repeated references. Both Object and its
      // prototype count towards the reference numbers used for shared data.
      if (value === Object) {
        hash.update('fn:');
        writeString(hash, '[native]');
        writeString(hash, 'function-name:Object');
      }
      const index = seen.get(value);
      if (index !== undefined) {
        writeString(hash, `[CIRCULAR:${index}]`);
        continue;
      }
      seen.set(value, seen.size);
      if (value === Object) hash.update('object:0:');
      else if (value instanceof Date) hash.update(`date:${value.toJSON()}`);
      else stack.push(children(hash, value));
    } else {
      throw new TypeError(`Unsupported legacy ID value: ${typeof value}`);
    }
  }

  return hash.digest('hex');
};
