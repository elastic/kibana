/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import type { WorkflowsApiService } from '../../../common/apis/workflows';
import { spaceTest } from '../../fixtures';

const getScheduledWorkflowYaml = (interval: string) => `
name: Scout Scheduled Save/Update Test
enabled: true
description: Scheduled workflow for save/update interval change test
triggers:
  - type: scheduled
    with:
      every: ${interval}
steps:
  - name: log_step
    type: console
    with:
      message: "Scheduled execution"
`;

// Passes YAML validation, but a weekly recurrence needs `byweekday`, so it cannot be scheduled.
const getInvalidScheduleYaml = () => `
name: Scout Invalid Schedule Draft
enabled: true
description: Scheduled workflow whose recurrence cannot be converted to a schedule
triggers:
  - type: scheduled
    with:
      rrule: { freq: WEEKLY, interval: 1, tzid: UTC }
steps:
  - name: log_step
    type: console
    with:
      message: "Never scheduled"
`;

spaceTest.describe('Scheduled workflow save and update', { tag: tags.deploymentAgnostic }, () => {
  let workflowsApi: WorkflowsApiService;
  let workflowId: string;

  spaceTest.setTimeout(300_000);

  spaceTest.beforeAll(async ({ apiServices }) => {
    workflowsApi = apiServices.workflowsApi;
    const created = await workflowsApi.create(getScheduledWorkflowYaml('1m'));
    workflowId = created.id;
  });

  spaceTest.afterAll(async () => {
    await workflowsApi.deleteAll();
  });

  spaceTest('updating a scheduled workflow with a changed interval succeeds', async () => {
    const getBefore = await workflowsApi.rawGetWorkflow(workflowId);
    expect(getBefore.status).toBe(200);
    expect(getBefore.data.yaml).toContain('every: 1m');

    const updateResponse = await workflowsApi.rawUpdate(workflowId, {
      yaml: getScheduledWorkflowYaml('5m'),
    });
    expect(updateResponse.status).toBe(200);
    expect(updateResponse.data.id).toBe(workflowId);

    const getAfter = await workflowsApi.rawGetWorkflow(workflowId);
    expect(getAfter.status).toBe(200);
    expect(getAfter.data.yaml).toContain('every: 5m');
  });

  spaceTest(
    'saving an enabled workflow with an invalid schedule stores a disabled draft',
    async () => {
      const draftId = (await workflowsApi.create(getScheduledWorkflowYaml('1m'))).id;

      const updateResponse = await workflowsApi.rawUpdate(draftId, {
        yaml: getInvalidScheduleYaml(),
      });

      expect(updateResponse.status).toBe(200);
      expect(updateResponse.data.valid).toBe(false);
      expect(updateResponse.data.enabled).toBe(false);
      // The draft keeps its yaml so it can be fixed, and nothing is left enabled to schedule.
      const saved = await workflowsApi.rawGetWorkflow(draftId);
      expect(saved.status).toBe(200);
      expect(saved.data.valid).toBe(false);
      expect(saved.data.enabled).toBe(false);
      expect(saved.data.yaml).toContain('freq: WEEKLY');
    }
  );

  spaceTest('creating a workflow with an invalid schedule stores a disabled draft', async () => {
    const created = await workflowsApi.create(getInvalidScheduleYaml());

    expect(created.valid).toBe(false);
    expect(created.enabled).toBe(false);
    const saved = await workflowsApi.rawGetWorkflow(created.id);
    expect(saved.data.valid).toBe(false);
    expect(saved.data.enabled).toBe(false);
  });
});
