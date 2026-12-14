/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { loggerMock } from '@kbn/logging-mocks';
import type { KibanaResponseFactory } from '@kbn/core/server';
import {
  ENTITY_RELATIONSHIPS_ACCESSES_AWS_CLOUDTRAIL_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_ACCESSES_CROWDSTRIKE_FDR_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_ACCESSES_ELASTIC_DEFEND_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_ACCESSES_SYSTEM_AUTH_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_ACCESSES_SYSTEM_SECURITY_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_ADMINISTERS_ACTIVE_DIRECTORY_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_AWS_CLOUDTRAIL_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_CROWDSTRIKE_FDR_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_ELASTIC_DEFEND_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_JAMF_PRO_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_SYSTEM_AUTH_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_SYSTEM_SECURITY_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_OWNS_ENTRA_ID_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_OWNS_OKTA_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_SUPERVISES_ENTRA_ID_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_SUPERVISES_GOOGLE_WORKSPACE_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_SUPERVISES_OKTA_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_SUPERVISES_SAILPOINT_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_SUPERVISES_WORKDAY_WORKFLOW_ID,
} from '@kbn/workflows/managed';
import type { EntityStoreRequestHandlerContext } from '../../../types';
import { handleInstallRelationshipWorkflows } from './install';

const DEFINITION_IDS = [
  ENTITY_RELATIONSHIPS_ACCESSES_AWS_CLOUDTRAIL_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_ACCESSES_CROWDSTRIKE_FDR_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_ACCESSES_ELASTIC_DEFEND_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_ACCESSES_SYSTEM_AUTH_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_ACCESSES_SYSTEM_SECURITY_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_ADMINISTERS_ACTIVE_DIRECTORY_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_AWS_CLOUDTRAIL_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_CROWDSTRIKE_FDR_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_ELASTIC_DEFEND_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_JAMF_PRO_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_SYSTEM_AUTH_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_SYSTEM_SECURITY_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_OWNS_ENTRA_ID_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_OWNS_OKTA_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_SUPERVISES_ENTRA_ID_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_SUPERVISES_GOOGLE_WORKSPACE_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_SUPERVISES_OKTA_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_SUPERVISES_SAILPOINT_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_SUPERVISES_WORKDAY_WORKFLOW_ID,
];
const getWorkflowId = (definitionId: string): string => `${definitionId}-my-space`;
const ACCOUNT_ID = 'kibana/entity_store_maintainers';
const BODY = { service_account_id: ACCOUNT_ID };

const createCtx = ({
  install = jest.fn().mockResolvedValue(undefined),
  isServerless = false,
  serviceAccountsEnabled = true,
  canManageSecurity = true,
  roleCount = 1,
}: {
  install?: jest.Mock;
  isServerless?: boolean;
  serviceAccountsEnabled?: boolean;
  canManageSecurity?: boolean;
  roleCount?: number;
} = {}) => {
  const logger = loggerMock.create();
  const hasPrivileges = jest.fn().mockResolvedValue({ has_all_requested: canManageSecurity });
  const queryRole = jest.fn().mockResolvedValue({ total: roleCount });
  return {
    ctx: {
      entityStore: Promise.resolve({
        core: {
          elasticsearch: { client: { asCurrentUser: { security: { hasPrivileges, queryRole } } } },
        },
        logger,
        namespace: 'my-space',
        isServerless,
        areServiceAccountsEnabled: () => serviceAccountsEnabled,
        getWorkflowsClient: jest.fn().mockResolvedValue({ managedWorkflows: { install } }),
        getManagedWorkflowsClient: jest.fn().mockResolvedValue({
          getWorkflowStatus: jest.fn(async (definitionId: string) => ({
            status: 'disabled',
            workflowId: getWorkflowId(definitionId),
          })),
          getInstalledWorkflowState: jest
            .fn()
            .mockResolvedValue({ templateValues: { serviceAccountId: ACCOUNT_ID } }),
        }),
      }),
    } as unknown as EntityStoreRequestHandlerContext,
    install,
    hasPrivileges,
    queryRole,
    logger,
  };
};

const createRes = () =>
  ({
    ok: jest.fn(({ body }) => ({ status: 200, payload: body })),
    badRequest: jest.fn(({ body }) => ({ status: 400, payload: body })),
    forbidden: jest.fn(({ body }) => ({ status: 403, payload: body })),
    customError: jest.fn(({ statusCode, body }) => ({ status: statusCode, payload: body })),
  }) as unknown as KibanaResponseFactory;

describe('handleInstallRelationshipWorkflows', () => {
  it('installs the workflows in the space of the request, bound to the account', async () => {
    const { ctx, install, hasPrivileges } = createCtx();

    const result = await handleInstallRelationshipWorkflows(ctx, BODY, createRes());

    expect(hasPrivileges).toHaveBeenCalledWith({ cluster: ['manage_security'] });
    for (const definitionId of DEFINITION_IDS) {
      expect(install).toHaveBeenCalledWith('entityStore', definitionId, {
        spaceId: 'my-space',
        workflowIdSuffix: 'my-space',
        values: { serviceAccountId: ACCOUNT_ID },
      });
    }
    expect(result).toEqual({
      status: 200,
      payload: {
        workflows: DEFINITION_IDS.map((definitionId) => ({
          definition_id: definitionId,
          workflow_id: getWorkflowId(definitionId),
          status: 'disabled',
          service_account_id: ACCOUNT_ID,
        })),
      },
    });
  });

  it('refuses when service accounts are disabled', async () => {
    const { ctx, install, hasPrivileges } = createCtx({ serviceAccountsEnabled: false });

    const result = await handleInstallRelationshipWorkflows(ctx, BODY, createRes());

    expect(result).toEqual({
      status: 400,
      payload: { message: expect.stringContaining('xpack.security.serviceAccounts.enabled') },
    });
    expect(hasPrivileges).not.toHaveBeenCalled();
    expect(install).not.toHaveBeenCalled();
  });

  it('refuses a caller without manage_security', async () => {
    const { ctx, install, queryRole } = createCtx({ canManageSecurity: false });

    const result = await handleInstallRelationshipWorkflows(ctx, BODY, createRes());

    expect(result).toEqual({
      status: 403,
      payload: { message: expect.stringContaining('manage_security') },
    });
    expect(queryRole).not.toHaveBeenCalled();
    expect(install).not.toHaveBeenCalled();
  });

  it.each([
    { isServerless: false, roleName: 'entity_store_maintainers' },
    { isServerless: true, roleName: '_entity_store_maintainers' },
  ])(
    'refuses when the role $roleName does not exist (serverless: $isServerless)',
    async ({ isServerless, roleName }) => {
      const { ctx, install, queryRole } = createCtx({ isServerless, roleCount: 0 });

      const result = await handleInstallRelationshipWorkflows(ctx, BODY, createRes());

      expect(queryRole).toHaveBeenCalledWith({ query: { term: { name: roleName } }, size: 1 });
      expect(result).toEqual({
        status: 400,
        payload: { message: expect.stringContaining(`[${roleName}]`) },
      });
      expect(install).not.toHaveBeenCalled();
    }
  );

  it('keeps the status of a Workflows error', async () => {
    const { ctx, logger } = createCtx({
      install: jest.fn().mockRejectedValue(Boom.conflict('owned by a user workflow')),
    });

    const result = await handleInstallRelationshipWorkflows(ctx, BODY, createRes());

    expect(result).toEqual({ status: 409, payload: { message: 'owned by a user workflow' } });
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it('responds with a server error when the install fails for another reason', async () => {
    const { ctx } = createCtx({ install: jest.fn().mockRejectedValue(new Error('boom')) });

    const result = await handleInstallRelationshipWorkflows(ctx, BODY, createRes());

    expect(result).toEqual({ status: 500, payload: { message: 'boom' } });
  });
});
