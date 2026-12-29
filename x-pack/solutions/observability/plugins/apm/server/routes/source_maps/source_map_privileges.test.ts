/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { SecurityPluginStart } from '@kbn/security-plugin/server';
import {
  canDeleteSourceMap,
  canListAllSpacesSourceMaps,
  canReplaceSourceMap,
} from './source_map_privileges';

const request = { spaceId: 'space-a' } as KibanaRequest;
const READ = { kibana: ['api:apm'] };
const WRITE = { kibana: ['api:apm', 'api:apm_write'] };

const getAuthz = ({ useRbac = true, hasAllRequested = true } = {}) => {
  const atSpace = jest.fn().mockResolvedValue({ hasAllRequested });
  const globally = jest.fn().mockResolvedValue({ hasAllRequested });
  const authz = {
    mode: { useRbacForRequest: () => useRbac },
    actions: { api: { get: (operation: string) => `api:${operation}` } },
    checkPrivilegesWithRequest: () => ({ atSpace, globally }),
  } as unknown as SecurityPluginStart['authz'];
  return { authz, atSpace, globally };
};

describe('source map privileges', () => {
  describe('canListAllSpacesSourceMaps', () => {
    it.each([true, false])('returns %s from the read check in all spaces', async (expected) => {
      const { authz, globally } = getAuthz({ hasAllRequested: expected });

      expect(await canListAllSpacesSourceMaps({ authz, request })).toBe(expected);
      expect(globally).toHaveBeenCalledWith(READ);
    });

    it('returns true without RBAC', async () => {
      const { authz, globally } = getAuthz({ useRbac: false, hasAllRequested: false });

      expect(await canListAllSpacesSourceMaps({ authz, request })).toBe(true);
      expect(await canListAllSpacesSourceMaps({ authz: undefined, request })).toBe(true);
      expect(globally).not.toHaveBeenCalled();
    });
  });

  describe('canDeleteSourceMap', () => {
    it('allows a source map of the current space without a privilege check', async () => {
      const { authz, atSpace, globally } = getAuthz({ hasAllRequested: false });

      expect(await canDeleteSourceMap({ authz, request, sourceMapSpaceId: 'space-a' })).toBe(true);
      expect(atSpace).not.toHaveBeenCalled();
      expect(globally).not.toHaveBeenCalled();
    });

    it.each([true, false])(
      'returns %s from the write check in all spaces for a source map of all spaces',
      async (expected) => {
        const { authz, globally } = getAuthz({ hasAllRequested: expected });

        expect(await canDeleteSourceMap({ authz, request, sourceMapSpaceId: '*' })).toBe(expected);
        expect(globally).toHaveBeenCalledWith(WRITE);
      }
    );

    it.each(['space-b', undefined])(
      'rejects a source map with space %s whatever the privileges',
      async (sourceMapSpaceId) => {
        const { authz, atSpace, globally } = getAuthz();

        expect(await canDeleteSourceMap({ authz, request, sourceMapSpaceId })).toBe(false);
        expect(atSpace).not.toHaveBeenCalled();
        expect(globally).not.toHaveBeenCalled();
      }
    );
  });

  describe('canReplaceSourceMap', () => {
    it.each(['space-a', undefined])(
      'allows a source map with space %s without a privilege check',
      async (sourceMapSpaceId) => {
        const { authz, atSpace, globally } = getAuthz({ hasAllRequested: false });

        expect(await canReplaceSourceMap({ authz, request, sourceMapSpaceId })).toBe(true);
        expect(atSpace).not.toHaveBeenCalled();
        expect(globally).not.toHaveBeenCalled();
      }
    );

    it.each([true, false])(
      'returns %s from the write check in the space of the source map',
      async (expected) => {
        const { authz, atSpace } = getAuthz({ hasAllRequested: expected });

        expect(await canReplaceSourceMap({ authz, request, sourceMapSpaceId: 'space-b' })).toBe(
          expected
        );
        expect(atSpace).toHaveBeenCalledWith('space-b', WRITE);
      }
    );

    it.each([true, false])(
      'returns %s from the write check in all spaces for a source map of all spaces',
      async (expected) => {
        const { authz, globally } = getAuthz({ hasAllRequested: expected });

        expect(await canReplaceSourceMap({ authz, request, sourceMapSpaceId: '*' })).toBe(expected);
        expect(globally).toHaveBeenCalledWith(WRITE);
      }
    );
  });
});
