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
  it('shows the link and who submissions run as when the form is live', async () => {
    setup();

    expect(await screen.findByTestId('workflowFormShareStatus')).toHaveTextContent('Live');
    expect(screen.getByTestId<HTMLInputElement>('workflowFormShareUrl').value).toBe(
      `${window.location.origin}/s/team/forms/the-form-link-id`
    );
    expect(screen.getByText(/Treat the link as a password/)).toBeInTheDocument();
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
