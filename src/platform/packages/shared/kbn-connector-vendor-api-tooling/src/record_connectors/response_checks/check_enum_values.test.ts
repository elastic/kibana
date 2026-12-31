/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ContractOperation } from '../../emulator/contract/operation';
import type { Responder } from '../../emulator/contract/types';
import type { ActionUnderCheck, OpenOptions } from './checked_action';
import { checkEnumValues, enumValueKey, setResponseField } from './check_enum_values';

const set = (body: unknown, field: string, value: string) =>
  setResponseField(
    body,
    field.split('/').filter((segment) => segment !== ''),
    value
  );

describe('setResponseField', () => {
  it('sets a nested field', () => {
    const body = { update: { type: 'VersionUpdate', id: 'u1' } };

    expect(set(body, 'update/type', 'PlatformVersionUpdate')).toBe(1);
    expect(body).toEqual({ update: { type: 'PlatformVersionUpdate', id: 'u1' } });
  });

  it('sets the field in each element of an array, whether the response is one or holds one', () => {
    const list = [{ state: 'a' }, { state: 'b' }];
    expect(set(list, 'items/state', 'locked')).toBe(2);
    expect(list).toEqual([{ state: 'locked' }, { state: 'locked' }]);

    const nested = { update: { params: [{ type: 'a' }, { type: 'b' }, { type: 'c' }] } };
    expect(set(nested, 'update/params/items/type', 'New')).toBe(3);
    expect(nested.update.params.map(({ type }) => type)).toEqual(['New', 'New', 'New']);
  });

  it('sets the elements of an array of values', () => {
    const body = { modes: ['a', 'b'] };

    expect(set(body, 'modes/items', 'c')).toBe(2);
    expect(body).toEqual({ modes: ['c', 'c'] });
  });

  it('keeps the type of the values the field holds', () => {
    const body = { level: 1, enabled: false, name: 'x' };

    set(body, 'level', '3');
    set(body, 'enabled', 'true');
    set(body, 'name', '7');

    expect(body).toEqual({ level: 3, enabled: true, name: '7' });
  });

  it('adds a field an object leaves out, as the sample does for optional ones', () => {
    const body = { update: { params: [{}, { value: 'v' }] } };

    expect(set(body, 'update/params/items/type', 'New')).toBe(2);
    expect(body).toEqual({ update: { params: [{ type: 'New' }, { value: 'v', type: 'New' }] } });
  });

  it('sets nothing when the objects the field is in are not in the response', () => {
    const body = { update: { id: 'u1' } };

    expect(set(body, 'update/params/items/type', 'New')).toBe(0);
    expect(set(body, 'other/type', 'New')).toBe(0);
    expect(set('text', 'type', 'New')).toBe(0);
    expect(set(body, '', 'New')).toBe(0);
    expect(body).toEqual({ update: { id: 'u1' } });
  });
});

// An action whose handler reads `update.type` of `GET /updates/{id}` and throws on `Bad`.
const actionUnderCheck = (calls: { refused: boolean } = { refused: false }): ActionUnderCheck => {
  const operation = { method: 'get', path: '/updates/{id}' } as unknown as ContractOperation;
  return {
    action: 'describeUpdate',
    inputs: [{ id: 'u1' }],
    baselineOf: async () => ({ overrides: false, overridden: new Set(), allOverridden: false }),
    open: async ({ respond }: OpenOptions = {}) => {
      const responder = respond as Responder;
      return {
        exceeded: () => false,
        emulator: { calls: calls.refused ? [{ token: false, status: 422 }] : [] },
        runAction: async () => {
          const { body } = await responder(operation, {} as never, {
            state: new Map(),
            next: async () => ({ statusCode: 200, body: { update: { id: 'u1', type: 'Old' } } }),
          });
          const { type } = (body as { update: { type: string } }).update;
          if (type === 'Bad') {
            throw new Error(`Unknown update type ${type}`);
          }
        },
      } as never;
    },
  };
};

describe('checkEnumValues', () => {
  const target = (...values: string[]) => ({
    operation: 'GET /updates/{id}',
    operations: ['GET /updates/{id}'],
    field: 'update/type',
    values,
  });

  it('returns the values the handler copes with, not those it throws on', async () => {
    const handled = await checkEnumValues(actionUnderCheck(), [target('Good', 'Bad')]);

    expect([...handled]).toEqual([enumValueKey('GET /updates/{id}', 'update/type', 'Good')]);
  });

  it('leaves out values of an operation the action does not call', async () => {
    const handled = await checkEnumValues(actionUnderCheck(), [
      { ...target('Good'), operations: ['GET /other'] },
    ]);

    expect([...handled]).toEqual([]);
  });

  it('does not blame the value for a request the emulator refused', async () => {
    const handled = await checkEnumValues(actionUnderCheck({ refused: true }), [target('Bad')]);

    expect([...handled]).toEqual([]);
  });
});
