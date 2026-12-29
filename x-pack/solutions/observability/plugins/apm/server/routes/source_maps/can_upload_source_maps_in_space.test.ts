/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { SecurityPluginStart } from '@kbn/security-plugin/server';
import { canUploadSourceMapsInSpace } from './can_upload_source_maps_in_space';

const request = {} as KibanaRequest;

const getAuthz = ({ useRbac, hasAllRequested }: { useRbac: boolean; hasAllRequested: boolean }) => {
  const atSpace = jest.fn().mockResolvedValue({ hasAllRequested });
  const authz = {
    mode: { useRbacForRequest: () => useRbac },
    actions: { api: { get: (operation: string) => `api:${operation}` } },
    checkPrivilegesWithRequest: () => ({ atSpace }),
  } as unknown as SecurityPluginStart['authz'];
  return { authz, atSpace };
};

describe('canUploadSourceMapsInSpace', () => {
  it.each([true, false])(
    'returns %s from the privilege check in the given space',
    async (hasAllRequested) => {
      const { authz, atSpace } = getAuthz({ useRbac: true, hasAllRequested });

      expect(await canUploadSourceMapsInSpace({ authz, request, spaceId: 'space-a' })).toBe(
        hasAllRequested
      );
      expect(atSpace).toHaveBeenCalledWith('space-a', { kibana: ['api:apm', 'api:apm_write'] });
    }
  );

  it('returns true without RBAC', async () => {
    const { authz, atSpace } = getAuthz({ useRbac: false, hasAllRequested: false });

    expect(await canUploadSourceMapsInSpace({ authz, request, spaceId: 'space-a' })).toBe(true);
    expect(await canUploadSourceMapsInSpace({ authz: undefined, request, spaceId: 'a' })).toBe(
      true
    );
    expect(atSpace).not.toHaveBeenCalled();
  });
});
