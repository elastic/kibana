/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { mockContext } from '../../../__tests__/commands/context_fixtures';
import { expectErrors } from '../../../__tests__/commands/validation';
import { validate } from './validate';

const check = (query: string, errors: string[] = []) =>
  expectErrors(query, errors, mockContext, 'into', validate);

describe('INTO validation', () => {
  it.each([
    'FROM index | INTO dest',
    'FROM index | INTO dest WITH { "collisions": "replace" }',
    'FROM index | INTO dest WITH { "collisions": "keep", "refresh": false, "keep_going": true }',
  ])('accepts %s', (query) => {
    check(query);
  });

  it('rejects a remote destination', () => {
    check('FROM index | INTO cluster:dest', [
      'INTO does not support a remote destination ["cluster:dest"]',
    ]);
  });

  it('rejects a selector in the destination', () => {
    check('FROM index | INTO dest::data', [
      'INTO does not support a selector in the destination ["dest::data"]',
    ]);
  });

  it('rejects a wildcard destination', () => {
    check('FROM index | INTO dest*', [
      'INTO needs a single index, alias or data stream, not a wildcard or a list ["dest*"]',
    ]);
  });

  it('rejects an unknown option', () => {
    check('FROM index | INTO dest WITH { "unknown": true }', ['Unknown parameter "unknown".']);
  });

  it('rejects an invalid collisions value', () => {
    check('FROM index | INTO dest WITH { "collisions": "overwrite" }', [
      'Invalid value "overwrite" for parameter "collisions". Expected one of: abort, replace, keep.',
    ]);
  });
});
