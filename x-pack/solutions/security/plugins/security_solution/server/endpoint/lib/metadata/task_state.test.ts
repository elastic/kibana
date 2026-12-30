/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { cloneDeep } from 'lodash';
import { stateSchemaByVersion } from './task_state';

describe('check transform task state', () => {
  describe('v1', () => {
    const v1 = stateSchemaByVersion[1];
    it('should work on empty object when running the up migration', () => {
      const result = v1.up({});
      expect(result).toMatchInlineSnapshot(`
        Object {
          "reinstallAttempts": 0,
          "restartAttempts": Object {},
        }
      `);
    });

    it(`shouldn't overwrite properties when running the up migration`, () => {
      const state = {
        restartAttempts: { foo: 1 },
        reinstallAttempts: 2,
      };
      const result = v1.up(cloneDeep(state));
      expect(result).toEqual(state);
    });

    it('should drop unknown properties when running the up migration', () => {
      const state = { foo: true };
      const result = v1.up(state);
      expect(result).not.toHaveProperty('foo');
    });
  });

  describe('v2', () => {
    const v2 = stateSchemaByVersion[2];
    it('should add the drift reinstall attempts to a v1 state when running the up migration', () => {
      const result = v2.up({ restartAttempts: { foo: 1 }, reinstallAttempts: 2 });
      expect(result).toEqual({
        restartAttempts: { foo: 1 },
        reinstallAttempts: 2,
        driftReinstallAttempts: 0,
      });
      expect(result.reinstallRunAt).toBeUndefined();
      expect(result.restartRunAt).toBeUndefined();
      expect(result.driftReinstallRunAt).toBeUndefined();
    });

    it(`shouldn't overwrite properties when running the up migration`, () => {
      const state = {
        restartAttempts: { foo: 1 },
        reinstallAttempts: 2,
        driftReinstallAttempts: 3,
        reinstallRunAt: '2026-01-01T00:00:00.000Z',
        restartRunAt: '2026-01-02T00:00:00.000Z',
        driftReinstallRunAt: '2026-01-03T00:00:00.000Z',
      };
      const result = v2.up(cloneDeep(state));
      expect(result).toEqual(state);
    });

    it('should drop unknown properties when running the up migration', () => {
      const state = { foo: true };
      const result = v2.up(state);
      expect(result).not.toHaveProperty('foo');
    });
  });
});
