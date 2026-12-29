/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EndpointPrivileges } from '../../../../common/endpoint/types';
import { useUserPrivileges } from '../../../common/components/user_privileges';
import { useCheckEndpointPermissions } from './check_permissions';
jest.mock('../../../common/components/user_privileges');

const usePrivilegesMock = useUserPrivileges as jest.MockedFunction<typeof useUserPrivileges>;

const mockPrivileges = (config: Partial<EndpointPrivileges>) => {
  usePrivilegesMock.mockReturnValue({
    // @ts-expect-error missing some values that are not required for testing purposes
    endpointPrivileges: config,
  });
};

describe('useCheckEndpointPermissions', () => {
  describe('with privileges', () => {
    beforeAll(() => {
      mockPrivileges({
        loading: false,
        canIsolateHost: true,
        canUnIsolateHost: true,
        canKillProcess: true,
        canSuspendProcess: true,
      });
    });

    it('returns false when user has privileges for isolate', () => {
      expect(useCheckEndpointPermissions('isolate')).toBe(false);
    });

    it('returns false when user has privileges for kill-process', () => {
      expect(useCheckEndpointPermissions('kill-process')).toBe(false);
    });

    it('returns false when no command is selected yet', () => {
      expect(useCheckEndpointPermissions('')).toBe(false);
    });
  });

  describe('without privileges', () => {
    beforeEach(() => {
      mockPrivileges({
        loading: false,
        canIsolateHost: false,
        canUnIsolateHost: false,
        canKillProcess: false,
        canSuspendProcess: false,
      });
    });

    it('returns true if user has no privilege to execute a command', () => {
      expect(useCheckEndpointPermissions('isolate')).toBe(true);
    });

    it('returns true for a command that is not known', () => {
      expect(useCheckEndpointPermissions('unknown-command')).toBe(true);
    });

    it('returns false when no command is selected yet', () => {
      expect(useCheckEndpointPermissions('')).toBe(false);
    });
  });
});
