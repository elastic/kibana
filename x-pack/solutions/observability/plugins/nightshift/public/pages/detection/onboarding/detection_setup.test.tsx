/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { SourceDraftToCreate } from '../../../data/sources/use_create_sources';
import { DetectionSetup } from './detection_setup';

const mockCreateSources = jest.fn();
const mockCreateAutomation = jest.fn();
const mockCompleted = jest.fn();
const mockWarning = jest.fn();
let mockCreationError: Error | undefined;
jest.mock('@kbn/react-kibana-mount', () => ({ toMountPoint: (node: React.ReactNode) => node }));
jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: () => ({
    services: {
      notifications: {
        toasts: { addSuccess: mockCompleted, addWarning: mockWarning, addError: jest.fn() },
      },
      rendering: {},
    },
  }),
}));
jest.mock('../../../data/automations/edit_permission', () => ({
  useAutomationPermissions: () => ({ canManage: true, isLoading: false }),
}));
jest.mock('../../../data/automations/use_automations', () => ({
  useCreateAutomation: () => ({
    mutateAsync: mockCreateAutomation,
    isError: Boolean(mockCreationError),
    error: mockCreationError,
  }),
}));
jest.mock('../../../components/entities/automation/create_flyout/create_automation_flyout', () => ({
  CreateAutomationFlyout: ({
    initialConfiguration,
    onSave,
  }: import('react').ComponentProps<
    typeof import('../../../components/entities/automation/create_flyout/create_automation_flyout').CreateAutomationFlyout
  >) =>
    initialConfiguration && (
      <button
        onClick={() =>
          onSave({
            ...initialConfiguration,
            name: 'Edited investigation',
            trigger: { rows: [{ kind: 'significant_event', severities: ['high'] }] },
          })
        }
      >
        Save configuration
      </button>
    ),
}));
jest.mock('../../../data/sources/use_create_sources', () => ({
  useCreateSources: () => ({ mutateAsync: mockCreateSources }),
}));
jest.mock('./setup_source_selection', () => ({
  SetupSourceSelection: ({ onChange }: { onChange: (sources: SourceDraftToCreate[]) => void }) => (
    <button
      onClick={() =>
        onChange([
          { draftId: 'logs', title: 'Logs', esql: 'FROM logs*' },
          { draftId: 'metrics', title: 'Metrics', esql: 'FROM metrics*' },
        ])
      }
    >
      Add logs
    </button>
  ),
}));

const selectSources = () => {
  const view = render(
    <I18nProvider>
      <EuiProvider>
        <DetectionSetup
          automationsHref="/automations"
          onSetupStart={() => {}}
          onSetupComplete={() => {}}
          sourceOnly={null}
        />
      </EuiProvider>
    </I18nProvider>
  );
  expect(screen.getByRole('button', { name: 'Enable detections' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Add logs' }));
  return view;
};

beforeEach(() => {
  jest.clearAllMocks();
  mockCreationError = undefined;
  mockCreateAutomation.mockResolvedValue({ id: 'automation', isEnabled: true });
  mockCreateSources.mockResolvedValue({ created: [{ id: 'logs' }, { id: 'metrics' }], failed: [] });
});

const editConfiguration = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Save configuration' }));
};
const finish = () => fireEvent.click(screen.getByRole('button', { name: 'Enable detections' }));
const failCreationOnce = (error = new Error('unavailable')) =>
  mockCreateAutomation.mockImplementationOnce(async () => {
    mockCreationError = error;
    throw error;
  });

it('restores edited settings when auto-investigation is switched back on and leaves abandoned setup unsaved', async () => {
  const view = selectSources();
  await editConfiguration();
  fireEvent.click(screen.getByRole('switch'));
  expect(screen.getByText('High')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Edit' })).toBeDisabled();
  fireEvent.click(screen.getByRole('switch'));
  expect(screen.getByRole('button', { name: 'Edit' })).toBeEnabled();
  expect(screen.getByText('High')).toBeInTheDocument();
  expect(screen.queryByText('Critical')).not.toBeInTheDocument();
  view.unmount();
  expect(mockCreateSources).not.toHaveBeenCalled();
  expect(mockCreateAutomation).not.toHaveBeenCalled();
});

it('creates an enabled automation with the edited configuration only on completion', async () => {
  selectSources();
  await editConfiguration();
  expect(mockCreateAutomation).not.toHaveBeenCalled();
  finish();
  await waitFor(() => expect(mockCompleted).toHaveBeenCalledTimes(1));
  expect(mockCreateSources.mock.invocationCallOrder[0]).toBeLessThan(
    mockCreateAutomation.mock.invocationCallOrder[0]
  );
  expect(mockCreateAutomation).toHaveBeenCalledWith(
    expect.objectContaining({
      name: 'Edited investigation',
      isEnabled: true,
      requestId: expect.any(String),
      trigger: { rows: [{ kind: 'significant_event', severities: ['high'] }] },
    })
  );
});

it('completes with sources only when the switch is off, even after editing', async () => {
  selectSources();
  await editConfiguration();
  fireEvent.click(screen.getByRole('switch'));
  finish();
  await waitFor(() => expect(mockCompleted).toHaveBeenCalledTimes(1));
  expect(mockCreateSources).toHaveBeenCalledTimes(1);
  expect(mockCreateAutomation).not.toHaveBeenCalled();
});

it('retries creation with the same request ID and without recreating successful sources', async () => {
  failCreationOnce();
  selectSources();
  finish();
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(mockCompleted).toHaveBeenCalledTimes(1));
  expect(mockCreateSources).toHaveBeenCalledTimes(1);
  expect(mockCreateAutomation).toHaveBeenCalledTimes(2);
  expect(mockCreateAutomation.mock.calls[0][0]).toEqual(mockCreateAutomation.mock.calls[1][0]);
  expect(mockWarning).not.toHaveBeenCalled();
});

it('links to a paused automation returned on retry without re-enabling it', async () => {
  failCreationOnce();
  mockCreateAutomation.mockResolvedValueOnce({ id: 'repaired', isEnabled: false });
  selectSources();
  finish();
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(mockWarning).toHaveBeenCalledTimes(1));
  const [{ title, text }] = mockWarning.mock.calls[0];
  expect(title).toMatch(/automation is paused/);
  const toast = render(<I18nProvider>{text}</I18nProvider>);
  expect(
    within(toast.container).getByRole('link', { name: 'Manage in Automations' })
  ).toHaveAttribute('href', '/automations/repaired');
  expect(mockCompleted).not.toHaveBeenCalled();
  expect(mockCreateAutomation).toHaveBeenCalledTimes(2);
});

it('links to Automations for an interrupted creation and can finish with sources only', async () => {
  failCreationOnce(
    Object.assign(new Error('Conflict'), {
      request: {},
      response: { status: 409 },
      body: { message: 'Waiting for the workflow.' },
    })
  );
  selectSources();
  finish();
  expect(await screen.findByText('Waiting for the workflow.')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Manage in Automations' })).toHaveAttribute(
    'href',
    '/automations'
  );
  fireEvent.click(screen.getByRole('button', { name: 'Continue with sources only' }));
  await waitFor(() => expect(mockWarning).toHaveBeenCalledTimes(1));
  const [{ title, text }] = mockWarning.mock.calls[0];
  expect(title).toMatch(/Check whether the automation was created/);
  const toast = render(<I18nProvider>{text}</I18nProvider>);
  expect(
    within(toast.container).getByRole('link', { name: 'Manage in Automations' })
  ).toHaveAttribute('href', '/automations');
  expect(mockCompleted).not.toHaveBeenCalled();
  expect(mockCreateSources).toHaveBeenCalledTimes(1);
  expect(mockCreateAutomation).toHaveBeenCalledTimes(1);
});

it('resubmits only failed sources before enabling the automation', async () => {
  mockCreateSources.mockResolvedValueOnce({
    created: [{ id: 'logs' }],
    failed: [{ draftId: 'metrics', error: new Error('Try again') }],
  });
  selectSources();
  fireEvent.click(screen.getByRole('button', { name: 'Enable detections' }));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Enable detections' })).toBeEnabled()
  );
  expect(mockCreateAutomation).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Enable detections' }));
  await waitFor(() => expect(mockCompleted).toHaveBeenCalledTimes(1));
  expect(mockCreateSources.mock.calls[1][0]).toEqual([
    expect.objectContaining({ draftId: 'metrics' }),
  ]);
  expect(mockCreateAutomation).toHaveBeenCalledTimes(1);
});
