/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-security/api';
import { apiTest } from '../fixtures';
import { SCHEDULE_TAGS } from '../fixtures/constants';
import {
  deleteAllWorkflowSchedules,
  getAlertsIndexPatternForSpace,
  getGenerateApi,
  getMonitoringApis,
  getSimpleGenerateBody,
  getSimpleWorkflowSchedule,
  getWorkflowSchedulesApis,
} from '../fixtures/helpers';

const UNKNOWN_EXECUTION_ID = 'unknown-execution-id';

// Running a workflow loads its definition internally but never returns it to the caller, so the
// routes that trigger runs require `workflowsManagement:execute` only. The `workflow_execute`
// sub-feature privilege grants it without `workflowsManagement:read`.
//
// Kept in its own spec file: Scout creates one custom role per worker, so building this role next
// to the monitor role in `rbac.spec.ts` would overwrite it.
apiTest.describe(
  'Workflow schedule API - RBAC, workflows execute without read',
  { tag: SCHEDULE_TAGS },
  () => {
    let adminHeaders: Record<string, string>;
    let executeOnlyHeaders: Record<string, string>;
    let spaceId: string;

    apiTest.beforeAll(async ({ samlAuth, scheduleSpace }) => {
      spaceId = scheduleSpace.id;

      const adminCredentials = await samlAuth.asInteractiveUser('admin');
      adminHeaders = { ...adminCredentials.cookieHeader };

      const executeOnlyCredentials = await samlAuth.asInteractiveUser({
        elasticsearch: {
          cluster: [],
          indices: [],
        },
        kibana: [
          {
            base: [],
            feature: {
              securitySolutionAlertsV1: ['read'],
              securitySolutionAttackDiscovery: ['all'],
              workflowsManagement: ['workflow_execute'],
            },
            spaces: ['*'],
          },
        ],
      });
      executeOnlyHeaders = { ...executeOnlyCredentials.cookieHeader };
    });

    apiTest.afterEach(async ({ discoveriesApi }) => {
      await deleteAllWorkflowSchedules(discoveriesApi, adminHeaders, spaceId);
    });

    apiTest('should authorize generating discoveries', async ({ discoveriesApi }) => {
      const executeOnlyApi = getGenerateApi(discoveriesApi, executeOnlyHeaders, spaceId);

      const response = await executeOnlyApi.generate(getSimpleGenerateBody(spaceId));
      const body = response.body as { execution_uuid?: string };

      expect(response).toHaveStatusCode(200);
      expect(typeof body.execution_uuid).toBe('string');
    });

    apiTest('should authorize creating a schedule', async ({ discoveriesApi }) => {
      const executeOnlyApis = getWorkflowSchedulesApis(discoveriesApi, executeOnlyHeaders, spaceId);

      const response = await executeOnlyApis.createSchedule(getSimpleWorkflowSchedule(spaceId));

      expect(response).toHaveStatusCode(200);
    });

    apiTest('should authorize updating a schedule', async ({ discoveriesApi }) => {
      const adminApis = getWorkflowSchedulesApis(discoveriesApi, adminHeaders, spaceId);
      const executeOnlyApis = getWorkflowSchedulesApis(discoveriesApi, executeOnlyHeaders, spaceId);

      const createResult = await adminApis.createSchedule(getSimpleWorkflowSchedule(spaceId));
      expect(createResult).toHaveStatusCode(200);
      const createdId = (createResult.body as Record<string, unknown>).id as string;

      const response = await executeOnlyApis.updateSchedule(createdId, {
        actions: [],
        name: 'Renamed by an execute-only user',
        params: {
          alerts_index_pattern: getAlertsIndexPatternForSpace(spaceId),
          api_config: {
            action_type_id: '.gen-ai',
            connector_id: 'test-connector-id',
          },
          size: 20,
        },
        schedule: { interval: '24h' },
      });

      expect(response).toHaveStatusCode(200);
    });

    apiTest('should authorize enabling a schedule', async ({ discoveriesApi }) => {
      const adminApis = getWorkflowSchedulesApis(discoveriesApi, adminHeaders, spaceId);
      const executeOnlyApis = getWorkflowSchedulesApis(discoveriesApi, executeOnlyHeaders, spaceId);

      const createResult = await adminApis.createSchedule(
        getSimpleWorkflowSchedule(spaceId, { enabled: false })
      );
      expect(createResult).toHaveStatusCode(200);
      const createdId = (createResult.body as Record<string, unknown>).id as string;

      const response = await executeOnlyApis.enableSchedule(createdId);

      expect(response).toHaveStatusCode(200);
    });

    // Monitoring routes still read workflow execution data, so they keep requiring workflows read.
    apiTest('should return 403 when reading execution tracking', async ({ apiClient }) => {
      const executeOnlyApis = getMonitoringApis(apiClient, executeOnlyHeaders, spaceId);

      const response = await executeOnlyApis.getExecutionTracking(UNKNOWN_EXECUTION_ID);

      expect(response).toHaveStatusCode(403);
    });
  }
);
