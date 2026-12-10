/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { asSpaceId } from '@kbn/core-spaces-common';
import { taskManagerMock } from '../mocks';
import { hasDecryptedCredential, keysBelongToTask, withDecryptedKeys } from './task_api_keys';

const userScope = (apiKeyId: string) => ({
  apiKeyId,
  spaceId: asSpaceId('default'),
  apiKeyCreatedByUser: false,
});

const taskWith = (overrides: Parameters<typeof taskManagerMock.createTask>[0] = {}) =>
  taskManagerMock.createTask({
    apiKey: 'stored',
    version: '1',
    userScope: userScope('id1'),
    ...overrides,
  });

describe('task_api_keys', () => {
  describe('hasDecryptedCredential', () => {
    it('is true when an API key or a UIAM API key was decrypted', () => {
      expect(hasDecryptedCredential({ apiKey: 'key' })).toBe(true);
      expect(hasDecryptedCredential({ uiamApiKey: 'key' })).toBe(true);
    });

    it('is false when nothing was decrypted', () => {
      expect(hasDecryptedCredential(undefined)).toBe(false);
      expect(hasDecryptedCredential({})).toBe(false);
    });
  });

  describe('keysBelongToTask', () => {
    it('matches keys with the same key ids', () => {
      expect(keysBelongToTask(taskWith(), { apiKey: 'k', userScope: userScope('id1') })).toBe(true);
    });

    it('does not match keys with other key ids', () => {
      expect(keysBelongToTask(taskWith(), { apiKey: 'k', userScope: userScope('id2') })).toBe(
        false
      );
    });

    it('does not match keys of another type than the task has', () => {
      expect(keysBelongToTask(taskWith(), { uiamApiKey: 'k', userScope: userScope('id1') })).toBe(
        false
      );
    });

    describe('for a task without key ids', () => {
      const task = () => taskWith({ userScope: undefined });

      it('matches keys of the same version', () => {
        expect(keysBelongToTask(task(), { apiKey: 'k', version: '1' })).toBe(true);
      });

      it('does not match keys of another version', () => {
        expect(keysBelongToTask(task(), { apiKey: 'k', version: '2' })).toBe(false);
      });

      it('matches when a version is not known', () => {
        expect(keysBelongToTask(task(), { apiKey: 'k' })).toBe(true);
        expect(
          keysBelongToTask(taskWith({ userScope: undefined, version: undefined }), {
            apiKey: 'k',
            version: '2',
          })
        ).toBe(true);
      });
    });
  });

  describe('withDecryptedKeys', () => {
    it('replaces the keys of the task with the decrypted ones', () => {
      expect(withDecryptedKeys(taskWith(), { apiKey: 'decrypted' }).apiKey).toBe('decrypted');
    });

    it('returns the task as stored when there are no keys', () => {
      const task = taskWith();
      expect(withDecryptedKeys(task, undefined)).toBe(task);
    });
  });
});
