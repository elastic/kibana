/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { WORKFLOWS_MANAGEMENT_FEATURE_ID } from '@kbn/workflows';
import { WorkflowsManagementUiActions } from '@kbn/workflows/common/privileges';
import { WorkflowFormShareModal } from './workflow_form_share_modal';
import type { WorkflowFormResponse } from '../../../../common/forms';
import { createStartServicesMock } from '../../../mocks';
import { TestProvider } from '../../../shared/mocks/test_providers';

const mockTelemetry = {
  reportWorkflowFormSharingViewed: jest.fn(),
  reportWorkflowFormPublished: jest.fn(),
  reportWorkflowFormLinkCopied: jest.fn(),
  reportWorkflowFormUnpublished: jest.fn(),
  reportWorkflowFormLinkRotated: jest.fn(),
};
jest.mock('../../../hooks/use_telemetry', () => ({ useTelemetry: () => mockTelemetry }));

const FORM_PATH = '/internal/workflows/workflow/wf-1/forms/default';

const liveForm: WorkflowFormResponse = {
  workflowId: 'wf-1',
  formId: 'default',
  access: { level: 'secret_link' },
  enabled: true,
  url: '/s/team/forms/the-form-link-id',
  status: { online: true, reasons: [] },
  canPublish: true,
};

/** The PUT routes return the stored form: no `status` and no `url`. */
const storedForm = {
  workflowId: 'wf-1',
  formId: 'default',
  access: { level: 'secret_link' },
  enabled: true,
  online: true,
};

const setup = (
  form: Partial<WorkflowFormResponse> = {},
  { canManage = true }: { canManage?: boolean } = {}
) => {
  const services = createStartServicesMock();
  services.application.capabilities = {
    ...services.application.capabilities,
    [WORKFLOWS_MANAGEMENT_FEATURE_ID]: {
      [WorkflowsManagementUiActions.manageForms]: canManage,
    },
  };
  services.http.get.mockResolvedValue({ ...liveForm, ...form });
  services.http.put.mockResolvedValue({});
  services.http.post.mockResolvedValue({});
  const onClose = jest.fn();
  render(
    <TestProvider services={services}>
      <WorkflowFormShareModal
        workflowId="wf-1"
        formId="default"
        serviceAccountId="kibana/forms"
        onClose={onClose}
      />
    </TestProvider>
  );
  return { services, onClose };
};

describe('WorkflowFormShareModal', () => {
  beforeEach(() => jest.clearAllMocks());

  it('shows the link and who submissions run as when the form is live', async () => {
    setup();

    expect(await screen.findByTestId('workflowFormShareStatus')).toHaveTextContent('Live');
    expect(screen.getByTestId<HTMLInputElement>('workflowFormShareUrl').value).toBe(
      `${window.location.origin}/s/team/forms/the-form-link-id`
    );
    expect(screen.getByText(/Share it only with the people who need it/)).toBeInTheDocument();
    expect(screen.getByText('kibana/forms')).toBeInTheDocument();
    expect(screen.getByText('Rotate link')).toBeInTheDocument();
    expect(
      screen.getByText('Get a new link. The current one stops working at once.')
    ).toBeInTheDocument();
    expect(
      screen.getByText('The link stops working. Publishing again brings back the same link.')
    ).toBeInTheDocument();
    expect(screen.getByTestId('workflowFormShareEnabled')).toBeChecked();
    expect(screen.getByTestId('workflowFormShareOpen')).toHaveAttribute('href');
  });

  it('shows only the blockers, with no link and no publish button, when the form cannot run', async () => {
    setup({
      access: null,
      status: { online: false, reasons: ['no_access_level', 'service_account_missing'] },
    });

    expect(await screen.findByTestId('workflowFormShareBlockers')).toHaveTextContent(
      'does not exist'
    );
    expect(screen.queryByTestId('workflowFormShareUrl')).not.toBeInTheDocument();
    expect(screen.queryByTestId('workflowFormSharePublish')).not.toBeInTheDocument();
  });

  it('keeps the controls of a published form that cannot run, so its link can be revoked', async () => {
    setup({ status: { online: false, reasons: ['service_account_disabled'] } });

    expect(await screen.findByTestId('workflowFormShareBlockers')).toHaveTextContent('disabled');
    expect(screen.getByTestId('workflowFormShareUrl')).toBeInTheDocument();
    expect(screen.getByTestId('workflowFormShareRotate')).toBeEnabled();
    expect(screen.getByTestId('workflowFormShareUnpublish')).toBeEnabled();
    expect(screen.getByTestId('workflowFormShareEnabled')).toBeEnabled();
  });

  it('shows the encryption blocker and no link when the server has no secret', async () => {
    setup({ url: null, status: { online: false, reasons: ['encryption_unavailable'] } });

    expect(await screen.findByTestId('workflowFormShareBlockers')).toHaveTextContent(
      'encryption key'
    );
    expect(screen.queryByTestId('workflowFormShareUrl')).not.toBeInTheDocument();
    expect(screen.queryByTestId('workflowFormShareRotate')).not.toBeInTheDocument();
    expect(screen.getByTestId('workflowFormShareUnpublish')).toBeInTheDocument();
  });

  it('publishes an unpublished form and loads it again', async () => {
    const { services } = setup({
      access: null,
      status: { online: false, reasons: ['no_access_level'] },
    });
    expect(await screen.findByTestId('workflowFormShareStatus')).toHaveTextContent('Not published');
    expect(screen.getByTestId('workflowFormShareCancel')).toBeInTheDocument();
    expect(screen.queryByTestId('workflowFormShareDone')).not.toBeInTheDocument();
    services.http.get.mockResolvedValue(liveForm);

    fireEvent.click(screen.getByTestId('workflowFormSharePublish'));

    await waitFor(() =>
      expect(services.http.put).toHaveBeenCalledWith(`${FORM_PATH}/access`, {
        version: '1',
        body: JSON.stringify({ access: { level: 'secret_link' } }),
      })
    );
    expect(await screen.findByTestId('workflowFormShareUrl')).toBeInTheDocument();
  });

  describe('telemetry', () => {
    it('reports the sharing controls once, with the form status', async () => {
      setup({ status: { online: false, reasons: ['workflow_disabled'] } });

      await screen.findByTestId('workflowFormShareStatus');

      expect(mockTelemetry.reportWorkflowFormSharingViewed).toHaveBeenCalledTimes(1);
      expect(mockTelemetry.reportWorkflowFormSharingViewed).toHaveBeenCalledWith({
        workflowId: 'wf-1',
        location: 'share_modal',
        form: expect.objectContaining({
          status: { online: false, reasons: ['workflow_disabled'] },
        }),
      });
    });

    it('reports a publish with the status of the form loaded again', async () => {
      const { services } = setup({
        access: null,
        status: { online: false, reasons: ['no_access_level'] },
      });
      const blockedStatus = { online: false, reasons: ['workflow_disabled'] };
      services.http.get.mockResolvedValue({ ...liveForm, status: blockedStatus });

      fireEvent.click(await screen.findByTestId('workflowFormSharePublish'));

      await waitFor(() =>
        expect(mockTelemetry.reportWorkflowFormPublished).toHaveBeenCalledWith({
          workflowId: 'wf-1',
          location: 'share_modal',
          status: blockedStatus,
        })
      );
    });

    it('reports an unpublish as access removed, and no publish', async () => {
      const { services } = setup();
      services.http.put.mockResolvedValue({ ...storedForm, access: null, online: false });
      fireEvent.click(await screen.findByTestId('workflowFormShareUnpublish'));
      fireEvent.click(screen.getByTestId('confirmModalConfirmButton'));

      await waitFor(() =>
        expect(mockTelemetry.reportWorkflowFormUnpublished).toHaveBeenCalledWith({
          workflowId: 'wf-1',
          location: 'share_modal',
          reason: 'access_removed',
        })
      );
      expect(mockTelemetry.reportWorkflowFormUnpublished).toHaveBeenCalledTimes(1);
      expect(mockTelemetry.reportWorkflowFormPublished).not.toHaveBeenCalled();
    });

    it('reports the accept-submissions switch turned off as disabled', async () => {
      const { services } = setup();
      services.http.put.mockResolvedValue({ ...storedForm, enabled: false, online: false });
      fireEvent.click(await screen.findByTestId('workflowFormShareEnabled'));

      await waitFor(() =>
        expect(mockTelemetry.reportWorkflowFormUnpublished).toHaveBeenCalledWith({
          workflowId: 'wf-1',
          location: 'share_modal',
          reason: 'disabled',
        })
      );
      expect(mockTelemetry.reportWorkflowFormUnpublished).toHaveBeenCalledTimes(1);
      expect(mockTelemetry.reportWorkflowFormPublished).not.toHaveBeenCalled();
    });

    it('reports the accept-submissions switch turned on as a publish', async () => {
      const { services } = setup({
        enabled: false,
        status: { online: false, reasons: ['form_disabled'] },
      });
      services.http.put.mockResolvedValue(storedForm);
      const toggle = await screen.findByTestId('workflowFormShareEnabled');
      services.http.get.mockResolvedValue(liveForm);
      fireEvent.click(toggle);

      await waitFor(() =>
        expect(mockTelemetry.reportWorkflowFormPublished).toHaveBeenCalledWith({
          workflowId: 'wf-1',
          location: 'share_modal',
          status: { online: true, reasons: [] },
        })
      );
      expect(mockTelemetry.reportWorkflowFormUnpublished).not.toHaveBeenCalled();
    });

    it('reports no publish when the form does not load again', async () => {
      const { services } = setup({
        enabled: false,
        status: { online: false, reasons: ['form_disabled'] },
      });
      services.http.put.mockResolvedValue(storedForm);
      const toggle = await screen.findByTestId('workflowFormShareEnabled');
      services.http.get.mockRejectedValue(new Error('Reload failed'));
      fireEvent.click(toggle);

      expect(await screen.findByText('Unable to load the form')).toBeInTheDocument();
      // The change is settled: the modal has no pending action left to report from.
      await waitFor(() => expect(screen.getByTestId('workflowFormShareDone')).toBeEnabled());
      expect(mockTelemetry.reportWorkflowFormPublished).not.toHaveBeenCalled();
    });

    it('reports a rotation of the link', async () => {
      const { services } = setup();
      services.http.post.mockResolvedValue({ url: '/s/team/forms/the-new-link-id' });
      fireEvent.click(await screen.findByTestId('workflowFormShareRotate'));
      fireEvent.click(screen.getByTestId('confirmModalConfirmButton'));

      await waitFor(() =>
        expect(mockTelemetry.reportWorkflowFormLinkRotated).toHaveBeenCalledWith({
          workflowId: 'wf-1',
          location: 'share_modal',
        })
      );
      expect(mockTelemetry.reportWorkflowFormLinkRotated).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['unpublish', 'workflowFormShareUnpublish', true],
      ['switch', 'workflowFormShareEnabled', false],
      ['rotation', 'workflowFormShareRotate', true],
    ])('reports nothing for a failed %s', async (_name, testSubj, needsConfirm) => {
      const { services } = setup();
      services.http.put.mockRejectedValue(new Error('No privilege'));
      services.http.post.mockRejectedValue(new Error('No privilege'));
      fireEvent.click(await screen.findByTestId(testSubj));
      if (needsConfirm) fireEvent.click(screen.getByTestId('confirmModalConfirmButton'));

      expect(await screen.findByTestId('workflowFormShareActionError')).toBeInTheDocument();
      expect(mockTelemetry.reportWorkflowFormUnpublished).not.toHaveBeenCalled();
      expect(mockTelemetry.reportWorkflowFormLinkRotated).not.toHaveBeenCalled();
      expect(mockTelemetry.reportWorkflowFormPublished).not.toHaveBeenCalled();
    });

    it('reports a copy of the link', async () => {
      // jsdom has no clipboard command for EuiCopy to call.
      document.execCommand = jest.fn(() => true);
      setup();

      fireEvent.click(await screen.findByTestId('workflowFormShareCopy'));

      expect(mockTelemetry.reportWorkflowFormLinkCopied).toHaveBeenCalledWith({
        workflowId: 'wf-1',
        location: 'share_modal',
      });
    });
  });

  it('asks before it rotates the link', async () => {
    const { services } = setup();
    fireEvent.click(await screen.findByTestId('workflowFormShareRotate'));

    expect(screen.getByTestId('workflowFormShareConfirm-rotate')).toHaveTextContent(
      'The current link stops working. Share the new one again.'
    );
    expect(services.http.post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('confirmModalConfirmButton'));

    await waitFor(() =>
      expect(services.http.post).toHaveBeenCalledWith(`${FORM_PATH}/_rotate`, { version: '1' })
    );
    expect(services.notifications.toasts.addSuccess).toHaveBeenCalledWith({
      title: 'Link rotated',
      text: 'Copy the new link. The previous one stopped working.',
    });
    await waitFor(() =>
      expect(screen.queryByTestId('workflowFormShareConfirm-rotate')).not.toBeInTheDocument()
    );
  });

  it('turns submissions off and explains that the link stays the same', async () => {
    const { services } = setup();
    services.http.get.mockResolvedValue({
      ...liveForm,
      enabled: false,
      status: { online: false, reasons: ['form_disabled'] },
    });

    fireEvent.click(await screen.findByTestId('workflowFormShareEnabled'));

    await waitFor(() =>
      expect(services.http.put).toHaveBeenCalledWith(`${FORM_PATH}/enabled`, {
        version: '1',
        body: JSON.stringify({ enabled: false }),
      })
    );
    expect(
      await screen.findByText('The form is offline. Turning it back on keeps the same link.')
    ).toBeVisible();
    expect(screen.queryByTestId('workflowFormShareOfflineReasons')).not.toBeInTheDocument();
    expect(screen.getByTestId('workflowFormShareStatus')).toHaveTextContent('Offline');
    expect(screen.getByTestId('workflowFormShareUrl')).toBeEnabled();
    expect(screen.getByTestId('workflowFormShareOpen')).toHaveAttribute('href');
  });

  it('warns when the workflow is disabled', async () => {
    setup({ status: { online: false, reasons: ['workflow_disabled'] } });

    expect(await screen.findByText(/The workflow is disabled/)).toBeVisible();
    expect(screen.getByTestId('workflowFormShareOfflineReasons')).toBeVisible();
    expect(screen.getByTestId('workflowFormShareUrl')).toBeEnabled();
    expect(screen.getByTestId('workflowFormShareOpen')).toHaveAttribute('href');
  });

  it('disables every change without the Manage forms privilege', async () => {
    setup({}, { canManage: false });

    expect(await screen.findByTestId('workflowFormShareEnabled')).toBeDisabled();
    expect(screen.getByTestId('workflowFormShareRotate')).toBeDisabled();
    expect(screen.getByTestId('workflowFormShareUnpublish')).toBeDisabled();
  });

  it('says who can publish, and disables Publish, without the publish privilege', async () => {
    const { services } = setup({
      access: null,
      status: { online: false, reasons: ['no_access_level'] },
      canPublish: false,
    });

    expect(await screen.findByTestId('workflowFormSharePublishPrivilege')).toHaveTextContent(
      'Publishing needs a security administrator. Ask one to publish this form.'
    );
    expect(screen.queryByText('Publish the form to get a link.')).not.toBeInTheDocument();
    expect(screen.getByTestId('workflowFormSharePublish')).toBeDisabled();

    fireEvent.click(screen.getByTestId('workflowFormSharePublish'));
    expect(services.http.put).not.toHaveBeenCalled();
  });

  it('says that Elasticsearch security is missing, not an administrator, when security is off', async () => {
    setup({
      access: null,
      status: { online: false, reasons: ['no_access_level'] },
      canPublish: false,
      cannotPublishReason: 'security_disabled',
    });

    expect(await screen.findByTestId('workflowFormSharePublishPrivilege')).toHaveTextContent(
      'Publishing needs Elasticsearch security.'
    );
    expect(screen.queryByText(/security administrator/)).not.toBeInTheDocument();
    expect(screen.getByTestId('workflowFormSharePublish')).toBeDisabled();
  });

  it.each([
    ['no_service_account', 'Set settings.run_as to a service account, then save the workflow.'],
    ['service_account_missing', 'Create it, or change settings.run_as.'],
    ['not_bound', 'Save the workflow to bind its service account.'],
    ['workflow_invalid', 'Fix the errors in the workflow, then save it.'],
  ] as const)(
    'tells a user without the publish privilege who can fix %s, on a form never published',
    async (reason, hint) => {
      setup({
        access: null,
        status: { online: false, reasons: ['no_access_level', reason] },
        canPublish: false,
        cannotPublishReason: 'missing_privilege',
      });

      expect(await screen.findByTestId('workflowFormShareBlockers')).toHaveTextContent(hint);
      expect(screen.getByTestId('workflowFormShareBlockersPrivilege')).toHaveTextContent(
        'These changes need a security administrator.'
      );
      expect(screen.queryByTestId('workflowFormSharePublish')).not.toBeInTheDocument();
    }
  );

  it('says who can publish when a blocker of a form never published needs no save', async () => {
    setup({
      access: null,
      status: { online: false, reasons: ['no_access_level', 'service_accounts_disabled'] },
      canPublish: false,
      cannotPublishReason: 'missing_privilege',
    });

    expect(await screen.findByTestId('workflowFormShareBlockersPrivilege')).toHaveTextContent(
      'Publishing needs a security administrator. Ask one to publish this form.'
    );
  });

  it('adds the sentence once on a published form, with the blockers', async () => {
    setup({
      status: { online: false, reasons: ['workflow_disabled', 'no_service_account'] },
      canPublish: false,
    });

    expect(await screen.findByTestId('workflowFormShareBlockersPrivilege')).toHaveTextContent(
      'These changes need a security administrator.'
    );
    expect(screen.getByTestId('workflowFormShareOfflineReasons')).toBeVisible();
    expect(screen.queryByTestId('workflowFormShareOfflinePrivilege')).not.toBeInTheDocument();
    expect(screen.getByTestId('workflowFormShareEnabled')).toBeEnabled();
    expect(screen.getByTestId('workflowFormShareRotate')).toBeEnabled();
  });

  it('adds the sentence to the offline hint when the workflow is disabled', async () => {
    setup({ status: { online: false, reasons: ['workflow_disabled'] }, canPublish: false });

    expect(await screen.findByTestId('workflowFormShareOfflineReasons')).toHaveTextContent(
      'The workflow is disabled. Enable it to accept submissions. These changes need a security administrator.'
    );
    expect(screen.getByTestId('workflowFormShareOfflinePrivilege')).toHaveTextContent(
      'These changes need a security administrator.'
    );
  });

  it.each([
    ['may publish', { canPublish: true }, {}],
    [
      'has no security',
      { canPublish: false, cannotPublishReason: 'security_disabled' as const },
      {},
    ],
    ['may not manage forms', { canPublish: false }, { canManage: false }],
  ])('adds no sentence to the hints when the user %s', async (_, check, options) => {
    setup(
      { status: { online: false, reasons: ['workflow_disabled', 'no_service_account'] }, ...check },
      options
    );

    expect(await screen.findByTestId('workflowFormShareBlockers')).toBeVisible();
    expect(screen.queryByTestId('workflowFormShareBlockersPrivilege')).not.toBeInTheDocument();
    expect(screen.queryByTestId('workflowFormShareOfflinePrivilege')).not.toBeInTheDocument();
  });

  it('disables only Unpublish without the publish privilege, and says why', async () => {
    setup({ canPublish: false });

    expect(await screen.findByTestId('workflowFormShareUnpublishRow')).toHaveTextContent(
      'Unpublishing needs a security administrator.'
    );
    expect(screen.getByTestId('workflowFormShareUnpublish')).toBeDisabled();
    expect(screen.getByTestId('workflowFormShareEnabled')).toBeEnabled();
    expect(screen.getByTestId('workflowFormShareRotate')).toBeEnabled();
  });

  it('names the Manage forms privilege first when the user lacks both', async () => {
    setup({ canPublish: false }, { canManage: false });

    expect(await screen.findByTestId('workflowFormShareUnpublishRow')).toHaveTextContent(
      'The link stops working.'
    );
    expect(screen.getByTestId('workflowFormShareUnpublish')).toBeDisabled();
  });

  it('asks before it unpublishes, and keeps the form when cancelled', async () => {
    const { services } = setup();
    fireEvent.click(await screen.findByTestId('workflowFormShareUnpublish'));

    expect(screen.getByTestId('workflowFormShareConfirm-unpublish')).toHaveTextContent(
      'Rotate it if it leaked.'
    );
    fireEvent.click(screen.getByTestId('confirmModalCancelButton'));

    expect(screen.queryByTestId('workflowFormShareConfirm-unpublish')).not.toBeInTheDocument();
    expect(services.http.put).not.toHaveBeenCalled();
  });

  it('shows the server message when a change fails', async () => {
    const { services } = setup();
    services.http.put.mockRejectedValue(new Error('Publishing needs manage_security'));

    fireEvent.click(await screen.findByTestId('workflowFormShareUnpublish'));
    fireEvent.click(screen.getByTestId('confirmModalConfirmButton'));

    expect(await screen.findByTestId('workflowFormShareActionError')).toHaveTextContent(
      'Publishing needs manage_security'
    );
  });

  it('stays on the confirmation while the change is running', async () => {
    const { services, onClose } = setup();
    services.http.post.mockReturnValue(new Promise(() => {}));

    fireEvent.click(await screen.findByTestId('workflowFormShareRotate'));
    fireEvent.click(screen.getByTestId('confirmModalConfirmButton'));
    fireEvent.click(screen.getByTestId('confirmModalCancelButton'));

    expect(screen.getByTestId('workflowFormShareConfirm-rotate')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});
