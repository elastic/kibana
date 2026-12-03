/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { fromKueryExpression } from '@kbn/es-query';
import { loggerMock, type MockedLogger } from '@kbn/logging-mocks';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import type { AuthenticatedUser } from '@kbn/core-security-common';
import type { SavedObject, SavedObjectsTypeAccessRules } from '@kbn/core-saved-objects-server';
import { SavedObjectTypeRegistry } from '@kbn/core-saved-objects-base-server-internal';
import { AccessRulesExtension } from './access_rules_extension';

const object = (type: string, id: string): SavedObject => ({
  type,
  id,
  attributes: {},
  references: [],
});

describe('AccessRulesExtension', () => {
  const request = httpServerMock.createKibanaRequest();
  const user = { username: 'elastic', profile_uid: 'uid' } as AuthenticatedUser;
  let logger: MockedLogger;
  let rules: jest.Mocked<Required<SavedObjectsTypeAccessRules>>;
  let extension: AccessRulesExtension;

  beforeEach(() => {
    logger = loggerMock.create();
    rules = {
      getReadFilter: jest.fn().mockResolvedValue(undefined),
      canRead: jest
        .fn()
        .mockImplementation(async (_context, objects: SavedObject[]) => objects.map(() => true)),
      canWrite: jest
        .fn()
        .mockImplementation(async (_context, _operation, objects: SavedObject[]) =>
          objects.map(() => true)
        ),
    };
    const registry = new SavedObjectTypeRegistry();
    // delegate so the deep-frozen registered type keeps calling the current mocks
    registry.registerType({
      name: 'ruled',
      hidden: false,
      namespaceType: 'single',
      mappings: { properties: {} },
      accessRules: {
        getReadFilter: (...args) => rules.getReadFilter(...args),
        canRead: (...args) => rules.canRead(...args),
        canWrite: (...args) => rules.canWrite(...args),
      },
    });
    registry.registerType({
      name: 'plain',
      hidden: false,
      namespaceType: 'single',
      mappings: { properties: {} },
    });
    extension = new AccessRulesExtension({
      typeRegistry: registry,
      request,
      getCurrentUser: () => user,
      logger,
    });
  });

  it('reports which types declare rules', () => {
    expect(extension.hasReadRules('ruled')).toBe(true);
    expect(extension.hasWriteRules('ruled')).toBe(true);
    expect(extension.hasReadRules('plain')).toBe(false);
    expect(extension.hasWriteRules('plain')).toBe(false);
    expect(extension.hasReadRules('unknown')).toBe(false);
  });

  it('passes the request, current user and namespace to rules', async () => {
    await extension.canRead({ objects: [object('ruled', '1')], namespace: 'space-a' });

    expect(rules.canRead).toHaveBeenCalledWith({ request, user, namespace: 'space-a' }, [
      object('ruled', '1'),
    ]);
  });

  describe('getReadFilters', () => {
    it('returns the rule result only for types that declare rules', async () => {
      const filter = fromKueryExpression('ruled.attributes.private:false');
      rules.getReadFilter.mockResolvedValue(filter);

      const result = await extension.getReadFilters({
        types: ['ruled', 'plain', 'ruled'],
        namespace: undefined,
      });

      expect(rules.getReadFilter).toHaveBeenCalledTimes(1);
      expect([...result.entries()]).toEqual([['ruled', { status: 'restricted', filter }]]);
    });

    it('reports unrestricted when the rule returns nothing', async () => {
      const result = await extension.getReadFilters({ types: ['ruled'], namespace: undefined });

      expect(result.get('ruled')).toEqual({ status: 'unrestricted' });
    });

    it('fails closed and logs when the rule rejects', async () => {
      rules.getReadFilter.mockRejectedValue(new Error('boom'));

      const result = await extension.getReadFilters({ types: ['ruled'], namespace: undefined });

      expect(result.get('ruled')).toEqual({ status: 'denied' });
      expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('boom'));
    });
  });

  describe('canRead / canWrite', () => {
    it('calls the rule once per type with that type only and maps results back in order', async () => {
      rules.canRead.mockImplementation(async (_context, objects) =>
        objects.map(({ id }) => id !== 'denied')
      );

      const result = await extension.canRead({
        objects: [object('ruled', 'denied'), object('plain', 'x'), object('ruled', 'ok')],
        namespace: undefined,
      });

      expect(rules.canRead).toHaveBeenCalledTimes(1);
      expect(rules.canRead.mock.calls[0][1].map(({ id }) => id)).toEqual(['denied', 'ok']);
      expect(result).toEqual([false, true, true]);
    });

    it('passes the operation to canWrite', async () => {
      await extension.canWrite({
        operation: 'delete',
        objects: [object('ruled', '1')],
        namespace: undefined,
      });

      expect(rules.canWrite).toHaveBeenCalledWith(expect.anything(), 'delete', [
        object('ruled', '1'),
      ]);
    });

    it('fails closed and logs when the rule throws', async () => {
      rules.canRead.mockRejectedValue(new Error('boom'));

      const result = await extension.canRead({
        objects: [object('ruled', '1'), object('plain', 'x')],
        namespace: undefined,
      });

      expect(result).toEqual([false, true]);
      expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('boom'));
    });

    it.each([
      ['too few results', []],
      ['too many results', [true, true]],
      ['a non-array', 'yes'],
    ])('fails closed when the rule returns %s', async (_label, returned) => {
      rules.canWrite.mockResolvedValue(returned as unknown as boolean[]);

      const result = await extension.canWrite({
        operation: 'update',
        objects: [object('ruled', '1')],
        namespace: undefined,
      });

      expect(result).toEqual([false]);
      expect(logger.error).toHaveBeenCalled();
    });

    it('treats non-boolean truthy values as denied', async () => {
      rules.canRead.mockResolvedValue(['yes'] as unknown as boolean[]);

      const result = await extension.canRead({
        objects: [object('ruled', '1')],
        namespace: undefined,
      });

      expect(result).toEqual([false]);
    });
  });

  describe('recursion', () => {
    it('does not evaluate rules for saved objects calls made from inside a rule', async () => {
      let nested: { readable: boolean[]; filters: number } | undefined;
      rules.canRead.mockImplementationOnce(async (_context, objects) => {
        // simulates the rule loading objects of its own type through a scoped client
        const readable = await extension.canRead({
          objects: [object('ruled', 'nested')],
          namespace: undefined,
        });
        const filters = await extension.getReadFilters({ types: ['ruled'], namespace: undefined });
        nested = { readable, filters: filters.size };
        return objects.map(() => true);
      });

      await extension.canRead({ objects: [object('ruled', '1')], namespace: undefined });

      expect(rules.canRead).toHaveBeenCalledTimes(1);
      expect(rules.getReadFilter).not.toHaveBeenCalled();
      expect(nested).toEqual({ readable: [true], filters: 0 });
    });

    it('evaluates rules again once the outer rule has completed', async () => {
      await extension.canRead({ objects: [object('ruled', '1')], namespace: undefined });
      await extension.canRead({ objects: [object('ruled', '2')], namespace: undefined });

      expect(rules.canRead).toHaveBeenCalledTimes(2);
    });
  });
});
