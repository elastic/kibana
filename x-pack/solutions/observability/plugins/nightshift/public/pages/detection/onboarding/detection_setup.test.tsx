/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { SourceDraftToCreate } from '../../../data/sources/use_create_sources';
import { DetectionSetup } from './detection_setup';

const mockCreateSources = jest.fn();
const mockToggle = jest.fn();
const mockCompleted = jest.fn();
const mockDraft = {
  id: 'draft',
  name: 'Investigate events',
  isEnabled: false,
  trigger: { rows: [{ kind: 'significant_event', severities: ['critical', 'high'] }] },
  runtime: {},
  execution: {},
  completions: [],
};
let mockEnsureFailed = false;
let mockMissingWorkflow = false;
jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: () => ({
    services: {
      notifications: { toasts: { addSuccess: mockCompleted, addError: jest.fn() } },
      rendering: {},
    },
  }),
}));
jest.mock('../../../data/automations/edit_permission', () => ({
  useAutomationPermissions: () => ({ canManage: true, isLoading: false }),
}));
jest.mock('../../../data/automations/use_automations', () => ({
  useEnsureDetectionAutomation: () => ({
    data: mockEnsureFailed ? undefined : mockDraft,
    isError: mockEnsureFailed,
    error: new Error('Automation service unavailable'),
    mutate: jest.fn(),
  }),
  useToggleAutomation: () => ({ mutateAsync: mockToggle }),
  useAutomationDetail: () => ({ data: { ...mockDraft, isWorkflowMissing: mockMissingWorkflow } }),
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

const openReview = () => {
  render(
    <I18nProvider>
      <EuiProvider>
        <DetectionSetup automationsHref="/automations" onRetainSetup={() => {}} sourceOnly={null} />
      </EuiProvider>
    </I18nProvider>
  );
  fireEvent.click(screen.getByRole('button', { name: 'Add logs' }));
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
};

beforeEach(() => {
  jest.clearAllMocks();
  mockEnsureFailed = false;
  mockMissingWorkflow = false;
  mockDraft.isEnabled = false;
  mockCreateSources.mockResolvedValue({ created: [{ id: 'logs' }], failed: [] });
});

it('retries activation without recreating successful sources', async () => {
  mockToggle.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValueOnce({});
  openReview();
  fireEvent.click(screen.getByRole('button', { name: 'Enable detection' }));
  await screen.findByText(/Try again to enable the automation/);
  fireEvent.click(screen.getByRole('button', { name: 'Enable detection' }));
  await waitFor(() => expect(mockCompleted).toHaveBeenCalledTimes(1));
  expect(mockCreateSources).toHaveBeenCalledTimes(1);
  expect(mockToggle).toHaveBeenCalledTimes(2);
});

it('links an already active automation and finishes without changing it', async () => {
  mockDraft.isEnabled = true;
  openReview();
  expect(screen.getByRole('link', { name: /Manage in Automations/ })).toHaveAttribute(
    'href',
    '/automations/draft'
  );
  expect(screen.getByRole('link', { name: /Manage in Automations/ })).toHaveAttribute(
    'target',
    '_blank'
  );
  expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Enable detection' }));
  await waitFor(() => expect(mockCompleted).toHaveBeenCalledTimes(1));
  expect(mockToggle).not.toHaveBeenCalled();
});

it('can explicitly finish with sources only when draft preparation fails', async () => {
  mockEnsureFailed = true;
  openReview();
  expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Continue with sources only' }));
  await waitFor(() => expect(mockCompleted).toHaveBeenCalledTimes(1));
  expect(mockToggle).not.toHaveBeenCalled();
});

it('resubmits only failed sources before enabling the automation', async () => {
  mockCreateSources.mockResolvedValueOnce({
    created: [{ id: 'logs' }],
    failed: [{ draftId: 'metrics', error: new Error('Try again') }],
  });
  openReview();
  fireEvent.click(screen.getByRole('button', { name: 'Enable detection' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Continue' }));
  expect(mockToggle).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Enable detection' }));
  await waitFor(() => expect(mockCompleted).toHaveBeenCalledTimes(1));
  expect(mockCreateSources.mock.calls[1][0]).toEqual([
    expect.objectContaining({ draftId: 'metrics' }),
  ]);
  expect(mockToggle).toHaveBeenCalledTimes(1);
});

it('links to repair a missing workflow and offers sources-only completion', async () => {
  mockMissingWorkflow = true;
  openReview();
  expect(screen.getByRole('link', { name: /Manage in Automations/ })).toHaveAttribute(
    'href',
    '/automations/draft'
  );
  fireEvent.click(screen.getByRole('button', { name: 'Continue with sources only' }));
  await waitFor(() => expect(mockCompleted).toHaveBeenCalledTimes(1));
  expect(mockToggle).not.toHaveBeenCalled();
});
