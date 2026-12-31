/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ServiceAccountWorkloadBinding } from '@kbn/core-security-common';
import { getWorkflowFormStatus } from './get_workflow_form_status';
import type { WorkflowFormDto } from '../forms/types';
import type { WorkflowProperties } from '../storage/workflow_storage';

const ACCOUNT = 'kibana/forms';

const onlineForm: WorkflowFormDto = {
  workflowId: 'wf-1',
  formId: 'default',
  access: { level: 'secret_link' },
  enabled: true,
  online: true,
};

const boundWorkflow = {
  enabled: true,
  valid: true,
  definition: { settings: { run_as: ACCOUNT } },
} as unknown as WorkflowProperties;

const setup = ({
  formsEnabled = true,
  canEncrypt = true,
  bindingsEnabled = true,
  boundAccountId = ACCOUNT as string | null,
  summary = { id: ACCOUNT, name: 'forms', enabled: true, assumable: true } as {
    id: string;
    name: string;
    enabled: boolean;
    assumable: boolean;
  } | null,
} = {}) => ({
  areFormsEnabled: jest.fn(async () => formsEnabled),
  canEncrypt,
  serviceAccountBindings: {
    isEnabled: jest.fn(() => bindingsEnabled),
    getWorkloadBinding: jest.fn(async () =>
      boundAccountId === null
        ? null
        : ({ serviceAccountId: boundAccountId } as ServiceAccountWorkloadBinding)
    ),
    getWorkloadServiceAccountSummary: jest.fn(async () => summary),
  },
});

const status = (
  deps: ReturnType<typeof setup>,
  form: Partial<WorkflowFormDto> = {},
  workflow: Partial<WorkflowProperties> = {}
) =>
  getWorkflowFormStatus(deps, {
    form: { ...onlineForm, ...form },
    workflow: { ...boundWorkflow, ...workflow } as WorkflowProperties,
    spaceId: 'default',
  });

describe('getWorkflowFormStatus', () => {
  it('is online when every check passes', async () => {
    const deps = setup();

    await expect(status(deps)).resolves.toEqual({ online: true, reasons: [] });
    expect(deps.serviceAccountBindings.getWorkloadServiceAccountSummary).toHaveBeenCalledWith({
      workloadType: 'workflow',
      workloadId: 'wf-1',
      spaceId: 'default',
    });
  });

  it('lists every reason at once', async () => {
    const result = await status(
      setup({ formsEnabled: false, canEncrypt: false }),
      { access: null, enabled: false, online: false },
      { enabled: false, valid: false, definition: undefined }
    );

    expect(result).toEqual({
      online: false,
      reasons: [
        'forms_disabled',
        'no_access_level',
        'form_disabled',
        'encryption_unavailable',
        'workflow_disabled',
        'workflow_invalid',
        'no_service_account',
      ],
    });
  });

  it('reports a missing encryption key from the deployment, not from the form', async () => {
    await expect(status(setup({ canEncrypt: false }), { online: false })).resolves.toEqual({
      online: false,
      reasons: ['encryption_unavailable'],
    });
  });

  it.each([
    ['service_accounts_disabled', { bindingsEnabled: false }],
    ['not_bound', { boundAccountId: null }],
    ['not_bound', { boundAccountId: 'kibana/other' }],
    ['service_account_missing', { summary: null }],
    [
      'service_account_disabled',
      { summary: { id: ACCOUNT, name: 'forms', enabled: false, assumable: true } },
    ],
    [
      'service_account_not_assumable',
      { summary: { id: ACCOUNT, name: 'forms', enabled: true, assumable: false } },
    ],
  ])('reports %s', async (reason, options) => {
    await expect(status(setup(options))).resolves.toEqual({ online: false, reasons: [reason] });
  });

  it('reports a private workflow', async () => {
    await expect(
      status(setup(), {}, { access_control: { access_mode: 'private', entries: [] } })
    ).resolves.toEqual({ online: false, reasons: ['workflow_private'] });
  });

  it('skips the binding read without an encryption key', async () => {
    const deps = setup({ canEncrypt: false });
    deps.serviceAccountBindings.getWorkloadBinding.mockRejectedValue(new Error('no key'));

    await expect(status(deps)).resolves.toEqual({
      online: false,
      reasons: ['encryption_unavailable'],
    });
    expect(deps.serviceAccountBindings.getWorkloadBinding).not.toHaveBeenCalled();
  });

  it('skips the account read when the binding does not match', async () => {
    const deps = setup({ boundAccountId: 'kibana/other' });

    await status(deps);

    expect(deps.serviceAccountBindings.getWorkloadServiceAccountSummary).not.toHaveBeenCalled();
  });
});
