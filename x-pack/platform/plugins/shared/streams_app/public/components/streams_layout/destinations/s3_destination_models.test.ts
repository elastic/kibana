/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parseS3RoleArn, validateS3RoleArn } from './s3_destination_models';

const ACCOUNT_PREFIX = 'arn:aws:iam::123456789012:';

describe('validateS3RoleArn', () => {
  it.each([
    ['a plain name', 'role/writer'],
    ['a path', 'role/team/writer'],
    ['a path with a symbol', 'role/team!/writer'],
    ['a deep path', 'role/a/b/c/writer'],
    ['a 64 character name', `role/${'a'.repeat(64)}`],
    ['a 510 character path', `role/${'a'.repeat(510)}/writer`],
  ])('accepts %s', (_, suffix) => {
    expect(validateS3RoleArn(`${ACCOUNT_PREFIX}${suffix}`)).toBeUndefined();
  });

  it.each([
    ['no name', 'role/'],
    ['a path and no name', 'role/team/'],
    ['a symbol in the name', 'role/team/wr!ter'],
    ['a 65 character name', `role/${'a'.repeat(65)}`],
    ['a 511 character path', `role/${'a'.repeat(511)}/writer`],
    ['a DEL character in the path', 'role/te\x7Fam/writer'],
  ])('rejects %s', (_, suffix) => {
    expect(validateS3RoleArn(`${ACCOUNT_PREFIX}${suffix}`)).toBe('invalid');
  });

  it('asks for a value after trim', () => {
    expect(validateS3RoleArn('  ')).toBe('required');
  });
});

describe('parseS3RoleArn', () => {
  it('returns the partition and the account ID of a role with a path', () => {
    expect(parseS3RoleArn(`${ACCOUNT_PREFIX}role/team/writer`)).toEqual({
      partition: 'aws',
      accountId: '123456789012',
    });
  });

  it('returns nothing for a name that is too long', () => {
    expect(parseS3RoleArn(`${ACCOUNT_PREFIX}role/${'a'.repeat(65)}`)).toBeUndefined();
  });
});
