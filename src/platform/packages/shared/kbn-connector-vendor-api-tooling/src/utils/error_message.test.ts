/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { errorMessage } from './error_message';

describe('errorMessage', () => {
  it.each([
    ['an error', new Error('Not found'), 'Not found'],
    // Errors from another realm, such as Jest's, aren't instances of this one's `Error`.
    ['an object with a message', { message: 'Not found' }, 'Not found'],
    ['an object whose message is no text', { message: 1 }, '[object Object]'],
    ['a string', 'Not found', 'Not found'],
    ['null', null, 'null'],
    ['undefined', undefined, 'undefined'],
  ])('reads the message of %s', (_, error, expected) => {
    expect(errorMessage(error)).toBe(expected);
  });
});
