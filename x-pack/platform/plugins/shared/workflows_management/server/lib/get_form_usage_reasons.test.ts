/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ServiceAccountWorkloadBinding } from '@kbn/core-security-common';
import type { FormUsageAttributes } from './get_form_usage_reasons';
import { FormAccountCheckError, getFormUsageReasons } from './get_form_usage_reasons';
import type { WorkflowProperties } from '../storage/workflow_storage';

const ACCOUNT = 'kibana/forms';
const CREATED_AT = '2026-01-01T00:00:00.000Z';

const form: FormUsageAttributes = {
  workflowId: 'wf-1',
  formId: 'default',
  access: { level: 'secret_link' },
  enabled: true,
  workflowCreatedAt: CREATED_AT,
};

const onlineWorkflow = {
  enabled: true,
  valid: true,
  created_at: CREATED_AT,
  definition: { settings: { run_as: ACCOUNT }, triggers: [{ type: 'form', title: 'Form' }] },
} as unknown as WorkflowProperties;

const reasons = ({
  workflow = onlineWorkflow as WorkflowProperties | null,
  isWorkflowsAvailable = true,
  formsEnabled = true,
  attributes = form,
  canEncrypt = true,
  getWorkloadBinding = async () => ({ serviceAccountId: ACCOUNT }) as ServiceAccountWorkloadBinding,
} = {}) => {
  const getWorkflowSource = jest.fn(async () => workflow);
  const result = getFormUsageReasons(
    {
      getWorkflowSource,
      isWorkflowsAvailable,
      areFormsEnabled: async () => formsEnabled,
      canEncrypt,
      serviceAccountBindings: {
        isEnabled: () => true,
        getWorkloadBinding,
        getWorkloadServiceAccountSummary: async () => ({
          id: ACCOUNT,
          name: 'forms',
          enabled: true,
          assumable: true,
        }),
      },
    },
    { form: attributes, spaceId: 'team-a' }
  );
  return { result, getWorkflowSource };
};

describe('getFormUsageReasons', () => {
  it('returns no reason for a form that serves', async () => {
    const { result, getWorkflowSource } = reasons();

    await expect(result).resolves.toEqual([]);
    expect(getWorkflowSource).toHaveBeenCalledWith('wf-1', 'team-a');
  });

  it('reports a missing workflow', async () => {
    await expect(reasons({ workflow: null }).result).resolves.toEqual(['workflow_not_found']);
  });

  it('reports a form of an earlier workflow with the same id, and nothing of the new workflow', async () => {
    const workflow = { ...onlineWorkflow, created_at: '2026-06-01T00:00:00.000Z', enabled: false };

    await expect(reasons({ workflow }).result).resolves.toEqual(['stale_form']);
  });

  it('reports a workflow without the form trigger', async () => {
    const workflow = {
      ...onlineWorkflow,
      definition: { ...onlineWorkflow.definition, triggers: [{ type: 'manual' }] },
    } as unknown as WorkflowProperties;

    await expect(reasons({ workflow }).result).resolves.toEqual(['trigger_missing']);
  });

  it('adds the license and offering gate to the other reasons', async () => {
    await expect(reasons({ isWorkflowsAvailable: false }).result).resolves.toEqual([
      'workflows_unavailable',
    ]);
    await expect(reasons({ isWorkflowsAvailable: false, workflow: null }).result).resolves.toEqual([
      'workflows_unavailable',
      'workflow_not_found',
    ]);
  });

  it('lists every reason of the author status', async () => {
    const workflow = {
      ...onlineWorkflow,
      enabled: false,
      definition: { ...onlineWorkflow.definition, settings: {} },
    } as unknown as WorkflowProperties;

    await expect(
      reasons({ workflow, formsEnabled: false, attributes: { ...form, enabled: false } }).result
    ).resolves.toEqual([
      'forms_disabled',
      'form_disabled',
      'workflow_disabled',
      'no_service_account',
    ]);
  });

  it('reports a missing encryption key for a workflow with a service account, without the binding read', async () => {
    const getWorkloadBinding = jest.fn().mockRejectedValue(new Error('no key'));

    await expect(reasons({ canEncrypt: false, getWorkloadBinding }).result).resolves.toEqual([
      'encryption_unavailable',
    ]);
    expect(getWorkloadBinding).not.toHaveBeenCalled();
  });

  it('keeps the reasons it found when the binding read throws', async () => {
    const workflow = {
      ...onlineWorkflow,
      enabled: false,
      definition: { ...onlineWorkflow.definition, triggers: [{ type: 'manual' }] },
    } as unknown as WorkflowProperties;
    const getWorkloadBinding = jest.fn().mockRejectedValue(new Error('boom'));

    const error = await reasons({ workflow, getWorkloadBinding }).result.catch((e) => e);

    expect(error).toBeInstanceOf(FormAccountCheckError);
    expect(error.reasons).toEqual(['workflow_disabled', 'trigger_missing']);
    expect(error.message).toBe('Form service account check failed: Error: boom');
  });
});
