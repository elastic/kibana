/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { GLOBAL_WORKFLOW_SPACE_ID } from '@kbn/workflows/server';
import { resolveWorkflowForm } from './resolve_workflow_form';
import { formDefinition, formRef, WORKFLOW_CREATED_AT } from '../forms/fake_form_store.mock';
import type { WorkflowFormMissReason } from '../forms/types';
import type { VerifyFormSecretResult } from '../forms/workflow_forms_system_client';
import type { WorkflowProperties } from '../storage/workflow_storage';

const boundFormDefinition = (formId?: string) => ({
  ...formDefinition(formId),
  settings: { run_as: 'service-account-1' },
});

const setup = (
  overrides: Partial<WorkflowProperties> | null = {},
  {
    bindingsEnabled = true,
    boundAccountId = 'service-account-1' as string | null,
    account = { enabled: true, assumable: true } as { enabled: boolean; assumable: boolean } | null,
  } = {}
) => {
  const workflow =
    overrides === null
      ? null
      : ({
          enabled: true,
          valid: true,
          created_at: WORKFLOW_CREATED_AT,
          definition: boundFormDefinition(),
          ...overrides,
        } as WorkflowProperties);
  const getWorkflowSource = jest.fn(async () => workflow);
  const formsSystemClient = {
    verifyFormSecret: jest.fn(async (): Promise<VerifyFormSecretResult> => ({
      ref: formRef,
      workflowCreatedAt: WORKFLOW_CREATED_AT,
    })),
  };
  const serviceAccountBindings = {
    isEnabled: jest.fn(() => bindingsEnabled),
    getWorkloadBinding: jest.fn(async () =>
      boundAccountId === null
        ? null
        : {
            pluginId: 'workflowsExecutionEngine',
            workloadType: 'workflow',
            workloadId: formRef.workflowId,
            spaceId: formRef.spaceId,
            serviceAccountId: boundAccountId,
            boundBy: { type: 'user' as const, username: 'admin' },
            boundAt: WORKFLOW_CREATED_AT,
          }
    ),
    getWorkloadServiceAccountSummary: jest.fn(async () =>
      account === null ? null : { id: 'service-account-1', name: 'forms', ...account }
    ),
  };
  const resolve = (spaceId = formRef.spaceId) =>
    resolveWorkflowForm(
      { getWorkflowSource, formsSystemClient, serviceAccountBindings },
      { form: { spaceId, formObjectId: 'form-object-1' }, secret: 'the-secret' }
    );
  return { resolve, workflow, getWorkflowSource, formsSystemClient, serviceAccountBindings };
};

describe('resolveWorkflowForm', () => {
  it('returns the workflow when every check passes', async () => {
    const { resolve, workflow, getWorkflowSource, formsSystemClient } = setup();

    await expect(resolve()).resolves.toEqual({ workflow, ref: formRef });
    expect(formsSystemClient.verifyFormSecret).toHaveBeenCalledWith(
      { spaceId: formRef.spaceId, formObjectId: 'form-object-1' },
      'the-secret'
    );
    expect(getWorkflowSource).toHaveBeenCalledWith(formRef.workflowId, formRef.spaceId);
  });

  it.each(['form_not_found', 'form_offline', 'secret_mismatch'] as const)(
    'returns %s from the form check, before it reads the workflow',
    async (reason) => {
      const { resolve, getWorkflowSource, formsSystemClient, serviceAccountBindings } = setup();
      formsSystemClient.verifyFormSecret.mockResolvedValue({ reason });

      await expect(resolve()).resolves.toEqual({ reason });
      expect(getWorkflowSource).not.toHaveBeenCalled();
      expect(serviceAccountBindings.getWorkloadBinding).not.toHaveBeenCalled();
    }
  );

  it('returns workflow_not_found when the workflow is missing, deleted, or global', async () => {
    const { resolve } = setup(null);
    await expect(resolve()).resolves.toEqual({ reason: 'workflow_not_found', ref: formRef });
  });

  it.each<[WorkflowFormMissReason, Partial<WorkflowProperties>]>([
    ['stale_form', { created_at: '2026-02-01T00:00:00.000Z' }],
    ['workflow_disabled', { enabled: false }],
    ['workflow_invalid', { valid: false }],
    ['trigger_missing', { definition: boundFormDefinition('other-form') }],
    ['no_service_account', { definition: formDefinition() }],
    ['workflow_private', { access_control: { access_mode: 'private', entries: [] } }],
  ])('returns %s and the form with the right secret', async (reason, overrides) => {
    const { resolve } = setup(overrides);
    await expect(resolve()).resolves.toEqual({ reason, ref: formRef });
  });

  it('reads the binding of the workflow in its space', async () => {
    const { resolve, serviceAccountBindings } = setup();

    await resolve();

    expect(serviceAccountBindings.getWorkloadBinding).toHaveBeenCalledWith({
      workloadType: 'workflow',
      workloadId: formRef.workflowId,
      spaceId: formRef.spaceId,
    });
  });

  it.each([
    ['service_accounts_disabled', 'service account execution is off', { bindingsEnabled: false }],
    ['not_bound', 'the workflow has no binding', { boundAccountId: null }],
    ['not_bound', 'the binding names another account', { boundAccountId: 'service-account-2' }],
    ['service_account_missing', 'the account does not exist', { account: null }],
    [
      'service_account_disabled',
      'the account is disabled',
      { account: { enabled: false, assumable: true } },
    ],
    [
      'service_account_not_assumable',
      'Kibana has no credential for the account',
      { account: { enabled: true, assumable: false } },
    ],
  ])('returns %s when %s', async (reason, _, accountState) => {
    const { resolve } = setup({}, accountState);
    await expect(resolve()).resolves.toEqual({ reason, ref: formRef });
  });

  it('never resolves a form in the global space', async () => {
    const { resolve, formsSystemClient } = setup();

    await expect(resolve(GLOBAL_WORKFLOW_SPACE_ID)).resolves.toEqual({ reason: 'global_space' });
    expect(formsSystemClient.verifyFormSecret).not.toHaveBeenCalled();
  });
});
