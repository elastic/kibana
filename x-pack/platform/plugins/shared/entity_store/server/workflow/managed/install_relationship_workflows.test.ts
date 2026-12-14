/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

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
import { installRelationshipWorkflows } from './install_relationship_workflows';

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

describe('installRelationshipWorkflows', () => {
  const install = jest.fn();
  const getWorkflowStatus = jest.fn();
  const getInstalledWorkflowState = jest.fn();

  const run = () =>
    installRelationshipWorkflows({
      workflowsClient: { managedWorkflows: { install } } as unknown as Parameters<
        typeof installRelationshipWorkflows
      >[0]['workflowsClient'],
      managedWorkflowsClient: { getWorkflowStatus, getInstalledWorkflowState },
      spaceId: 'my-space',
      serviceAccountId: ACCOUNT_ID,
    });

  beforeEach(() => {
    jest.clearAllMocks();
    install.mockResolvedValue(undefined);
    getWorkflowStatus.mockImplementation(async (definitionId: string) => ({
      status: 'disabled',
      workflowId: getWorkflowId(definitionId),
    }));
    getInstalledWorkflowState.mockResolvedValue({
      templateValues: { serviceAccountId: ACCOUNT_ID },
    });
  });

  it('installs each workflow once per space, bound to the account, as this plugin', async () => {
    await run();

    expect(install.mock.calls).toEqual(
      DEFINITION_IDS.map((definitionId) => [
        'entityStore',
        definitionId,
        {
          spaceId: 'my-space',
          workflowIdSuffix: 'my-space',
          values: { serviceAccountId: ACCOUNT_ID },
        },
      ])
    );
  });

  it('reports the stored state and account of each workflow', async () => {
    const installed = await run();

    for (const definitionId of DEFINITION_IDS) {
      expect(getWorkflowStatus).toHaveBeenCalledWith(definitionId, {
        spaceId: 'my-space',
        workflowIdSuffix: 'my-space',
      });
      expect(getInstalledWorkflowState).toHaveBeenCalledWith(
        getWorkflowId(definitionId),
        'my-space'
      );
    }
    expect(installed).toEqual(
      DEFINITION_IDS.map((definitionId) => ({
        definition_id: definitionId,
        workflow_id: getWorkflowId(definitionId),
        status: 'disabled',
        service_account_id: ACCOUNT_ID,
      }))
    );
  });

  it('reports the account a workflow was left running as when the install did not write', async () => {
    getInstalledWorkflowState.mockResolvedValue({
      templateValues: { serviceAccountId: 'kibana/another_account' },
    });

    const [workflow] = await run();

    expect(workflow.service_account_id).toBe('kibana/another_account');
  });

  it('reports a workflow that the install did not write as missing, with no account', async () => {
    getWorkflowStatus.mockResolvedValue({
      status: 'missing',
      workflowId: getWorkflowId(DEFINITION_IDS[0]),
    });
    getInstalledWorkflowState.mockResolvedValue(null);

    const [workflow] = await run();

    expect(workflow).toEqual(
      expect.objectContaining({ status: 'missing', service_account_id: null })
    );
  });

  it('fails when the install fails', async () => {
    install.mockRejectedValue(new Error('conflict'));

    await expect(run()).rejects.toThrow('conflict');
    expect(getWorkflowStatus).not.toHaveBeenCalled();
  });
});
