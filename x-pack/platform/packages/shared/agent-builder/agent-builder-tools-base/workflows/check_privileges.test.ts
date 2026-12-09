/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core-http-server';
import type { SecurityPluginStart } from '@kbn/security-plugin-types-server';
import { WorkflowsManagementApiActions } from '@kbn/workflows';
import {
  hasWorkflowReadPrivilege,
  hasWorkflowReadManagedPrivilege,
  hasWorkflowExecutionReadPrivilege,
  hasWorkflowExecutionReadManagedPrivilege,
  hasWorkflowExecutePrivilege,
} from './check_privileges';

const request = {} as KibanaRequest;
const spaceId = 'default';

const createSecurityMock = (hasAllRequested: boolean) => {
  const atSpace = jest.fn().mockResolvedValue({ hasAllRequested });
  const checkPrivilegesWithRequest = jest.fn().mockReturnValue({ atSpace });
  const get = jest.fn((action: string) => `api:${action}`);

  const security = {
    authz: {
      actions: { api: { get } },
      checkPrivilegesWithRequest,
    },
  } as unknown as SecurityPluginStart;

  return { security, atSpace, get };
};

describe('workflow privilege checks', () => {
  describe('when the security plugin is disabled', () => {
    it('allows read', async () => {
      await expect(
        hasWorkflowReadPrivilege({ security: undefined, request, spaceId })
      ).resolves.toBe(true);
    });

    it('allows execute', async () => {
      await expect(
        hasWorkflowExecutePrivilege({ security: undefined, request, spaceId })
      ).resolves.toBe(true);
    });

    it('allows execution reads', async () => {
      await expect(
        hasWorkflowExecutionReadPrivilege({ security: undefined, request, spaceId })
      ).resolves.toBe(true);
    });
  });

  describe('hasWorkflowReadPrivilege', () => {
    it('checks the read privilege and returns the verdict', async () => {
      const { security, atSpace, get } = createSecurityMock(true);

      await expect(hasWorkflowReadPrivilege({ security, request, spaceId })).resolves.toBe(true);

      expect(get).toHaveBeenCalledWith(WorkflowsManagementApiActions.read);
      expect(atSpace).toHaveBeenCalledWith(spaceId, {
        kibana: [`api:${WorkflowsManagementApiActions.read}`],
      });
    });

    it('returns false when not authorized', async () => {
      const { security } = createSecurityMock(false);
      await expect(hasWorkflowReadPrivilege({ security, request, spaceId })).resolves.toBe(false);
    });
  });

  describe('hasWorkflowExecutionReadPrivilege', () => {
    it('requires execution read in the requested space', async () => {
      const { security, atSpace } = createSecurityMock(true);

      await expect(
        hasWorkflowExecutionReadPrivilege({ security, request, spaceId: 'another-space' })
      ).resolves.toBe(true);

      expect(security.authz.checkPrivilegesWithRequest).toHaveBeenCalledWith(request);
      expect(atSpace).toHaveBeenCalledWith('another-space', {
        kibana: [`api:${WorkflowsManagementApiActions.readExecution}`],
      });
    });

    it('does not require workflow read', async () => {
      const { security, atSpace } = createSecurityMock(true);

      await hasWorkflowExecutionReadPrivilege({ security, request, spaceId });

      expect(atSpace.mock.calls[0][1].kibana).not.toContain(
        `api:${WorkflowsManagementApiActions.read}`
      );
    });

    it('denies execution reads when readExecution is missing', async () => {
      const { security } = createSecurityMock(false);

      await expect(hasWorkflowExecutionReadPrivilege({ security, request, spaceId })).resolves.toBe(
        false
      );
    });
  });

  describe('hasWorkflowReadManagedPrivilege', () => {
    it('requires managed read', async () => {
      const { security, atSpace } = createSecurityMock(true);

      await expect(hasWorkflowReadManagedPrivilege({ security, request, spaceId })).resolves.toBe(
        true
      );

      expect(atSpace).toHaveBeenCalledWith(spaceId, {
        kibana: [`api:${WorkflowsManagementApiActions.readManaged}`],
      });
    });

    it('returns false when not authorized', async () => {
      const { security } = createSecurityMock(false);
      await expect(hasWorkflowReadManagedPrivilege({ security, request, spaceId })).resolves.toBe(
        false
      );
    });

    it('allows access when the security plugin is disabled', async () => {
      await expect(
        hasWorkflowReadManagedPrivilege({ security: undefined, request, spaceId })
      ).resolves.toBe(true);
    });
  });

  describe('hasWorkflowExecutionReadManagedPrivilege', () => {
    it('requires managed execution read', async () => {
      const { security, atSpace } = createSecurityMock(true);

      await expect(
        hasWorkflowExecutionReadManagedPrivilege({ security, request, spaceId })
      ).resolves.toBe(true);

      expect(atSpace).toHaveBeenCalledWith(spaceId, {
        kibana: [`api:${WorkflowsManagementApiActions.readManagedExecution}`],
      });
    });

    it('returns false when not authorized', async () => {
      const { security } = createSecurityMock(false);
      await expect(
        hasWorkflowExecutionReadManagedPrivilege({ security, request, spaceId })
      ).resolves.toBe(false);
    });
  });

  describe('hasWorkflowExecutePrivilege', () => {
    it('requires execute only, so a workflow can be run without reading its definition', async () => {
      const { security, atSpace } = createSecurityMock(true);

      await expect(hasWorkflowExecutePrivilege({ security, request, spaceId })).resolves.toBe(true);

      expect(atSpace).toHaveBeenCalledWith(spaceId, {
        kibana: [`api:${WorkflowsManagementApiActions.execute}`],
      });
    });

    it('returns false when not authorized', async () => {
      const { security } = createSecurityMock(false);
      await expect(hasWorkflowExecutePrivilege({ security, request, spaceId })).resolves.toBe(
        false
      );
    });
  });
});
