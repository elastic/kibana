/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import type { StatusChangeHandle, StatusSlotRenderProps } from '@kbn/agentic-investigations-common';
import { ConnectedStatusToggle } from './connected_status_toggle';
import { statusSignal } from './status_signal';

const mockSettleDeclinedProposals = jest.fn();
const mockSetInvestigationStatus = jest.fn();
const mockAddSuccess = jest.fn();
const mockAddDanger = jest.fn();

jest.mock('@kbn/kibana-react-plugin/public', () => ({
  useKibana: () => ({
    services: {
      notifications: { toasts: { addSuccess: mockAddSuccess, addDanger: mockAddDanger } },
    },
  }),
}));

jest.mock('@kbn/agentic-investigations-common', () => ({
  StatusToggle: ({
    onChange,
    isLoading,
  }: {
    onChange: (status: 'open' | 'closed') => void;
    isLoading?: boolean;
  }) => (
    <>
      <button onClick={() => onChange('closed')}>toggle</button>
      <button onClick={() => onChange('open')}>reopen</button>
      {isLoading && <span data-test-subj="statusLoading" />}
    </>
  ),
}));

jest.mock('@kbn/proposals-plugin/public', () => ({
  queryKeys: { proposals: { all: ['proposals'] } },
}));

const previewData = {
  pending_proposal_count: 1,
  pending_proposals: [{ id: 'p-1', action_name: 'a' }],
  requires_discard_reason: true,
};

jest.mock('../../../investigations/hooks/use_investigations_api', () => ({
  useSetInvestigationStatus: () => ({ mutate: mockSetInvestigationStatus, isLoading: false }),
  useInvestigationClosePreview: () => ({
    data: previewData,
    isFetching: false,
    isError: false,
    refetch: jest.fn(),
  }),
}));

jest.mock('../../../escalations/hooks/use_escalations_api', () => ({
  useSetEscalationStatus: () => ({ mutate: jest.fn(), isLoading: false }),
  useEscalationClosePreview: () => ({ data: undefined, refetch: jest.fn() }),
}));

jest.mock('../../../investigations/hooks/use_can_manage_investigations', () => ({
  useCanManageInvestigations: () => true,
}));

jest.mock('../../../escalations/hooks/use_escalation_privileges', () => ({
  useCanManageEscalations: () => true,
}));

jest.mock('./use_settle_declined_proposals', () => ({
  useSettleDeclinedProposals: () => mockSettleDeclinedProposals,
}));

jest.mock('../close_confirmation/close_investigation_modal', () => ({
  CloseInvestigationModal: ({ onConfirm }: { onConfirm: (params: object) => void }) => (
    <button onClick={() => onConfirm({ dismissReason: 'no_reason' })}>confirm close</button>
  ),
}));

const closeInvestigation = (dismissedProposalIds: string[], skipConfirmation = false) => {
  mockSetInvestigationStatus.mockImplementation((_vars, { onSuccess }) =>
    onSuccess({ failed_proposal_ids: [], dismissed_proposal_ids: dismissedProposalIds })
  );

  const queryClient = new QueryClient();
  const invalidateQueries = jest.spyOn(queryClient, 'invalidateQueries');
  render(
    <QueryClientProvider client={queryClient}>
      <ConnectedStatusToggle conversationId="conv-1" templateId="investigation" status="open" />
    </QueryClientProvider>
  );

  fireEvent.click(screen.getByText('toggle'));
  if (!skipConfirmation) {
    fireEvent.click(screen.getByText('confirm close'));
  }

  return { invalidateQueries };
};

describe('ConnectedStatusToggle closing an investigation', () => {
  let bump: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    previewData.requires_discard_reason = true;
    bump = jest.spyOn(statusSignal, 'bump');
  });

  afterEach(() => {
    bump.mockRestore();
  });

  it('hands the dismissed proposals to the settle hook and defers the proposals refresh', () => {
    const { invalidateQueries } = closeInvestigation(['p-1', 'p-2']);

    expect(mockSettleDeclinedProposals).toHaveBeenCalledWith(['p-1', 'p-2']);
    // An early proposals refetch would read them as pending and drop the `Declining` state.
    expect(invalidateQueries).not.toHaveBeenCalledWith({ queryKey: ['proposals'] });
    expect(bump).not.toHaveBeenCalled();
    expect(mockAddSuccess).toHaveBeenCalledTimes(1);
  });

  it('refreshes proposals straight away when the close dismissed none', () => {
    const { invalidateQueries } = closeInvestigation([]);

    expect(mockSettleDeclinedProposals).not.toHaveBeenCalled();
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ['proposals'] });
    expect(bump).toHaveBeenCalledTimes(1);
  });

  it('closes straight away, with no confirmation, when no proposal needs a reason', async () => {
    previewData.requires_discard_reason = false;

    closeInvestigation(['p-1'], true);

    await waitFor(() => expect(mockSetInvestigationStatus).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('confirm close')).not.toBeInTheDocument();
    expect(mockSetInvestigationStatus).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({ status: 'closed', dismiss_reason: undefined }),
      }),
      expect.anything()
    );
  });

  it('reports a skipped close that the server rejected, and lets the user try again', async () => {
    previewData.requires_discard_reason = false;
    mockSetInvestigationStatus.mockImplementation((_vars, { onError }) =>
      onError(
        Object.assign(new Error('Conflict'), {
          request: {},
          response: { status: 409 },
          body: { attributes: { code: 'close_targets_changed' } },
        })
      )
    );

    render(
      <QueryClientProvider client={new QueryClient()}>
        <ConnectedStatusToggle conversationId="conv-1" templateId="investigation" status="open" />
      </QueryClientProvider>
    );
    fireEvent.click(screen.getByText('toggle'));

    await waitFor(() => expect(mockAddDanger).toHaveBeenCalledTimes(1));
    // The attempt ended: nothing is left mounted that would swallow the next click.
    expect(screen.queryByText('confirm close')).not.toBeInTheDocument();
  });
});

describe('ConnectedStatusToggle while the conversation refreshes', () => {
  let finishRefetch: () => void;
  const refetchConversation = jest.fn(
    () => new Promise<void>((resolve) => (finishRefetch = resolve))
  );

  const renderToggle = (props: {
    status: 'open' | 'closed';
    refetch?: () => Promise<void>;
    registerStatusChange?: StatusSlotRenderProps['registerStatusChange'];
  }) =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ConnectedStatusToggle
          conversationId="conv-1"
          templateId="investigation"
          status={props.status}
          refetchConversation={'refetch' in props ? props.refetch : refetchConversation}
          registerStatusChange={props.registerStatusChange}
        />
      </QueryClientProvider>
    );

  beforeEach(() => {
    jest.clearAllMocks();
    previewData.requires_discard_reason = true;
    mockSetInvestigationStatus.mockImplementation((_vars, { onSuccess }) =>
      onSuccess({ failed_proposal_ids: [], dismissed_proposal_ids: [] })
    );
  });

  it('stays loading after a re-open until the refetch finishes', async () => {
    renderToggle({ status: 'closed' });

    fireEvent.click(screen.getByText('reopen'));

    expect(screen.getByTestId('statusLoading')).toBeInTheDocument();
    await act(async () => finishRefetch());
    expect(screen.queryByTestId('statusLoading')).not.toBeInTheDocument();
  });

  /** Renders the toggle with a registration that keeps the latest handle it was given. */
  const renderWithHandle = (status: 'open' | 'closed') => {
    const handles: StatusChangeHandle[] = [];
    renderToggle({
      status,
      registerStatusChange: (handle) => {
        handles.push(handle);
        return () => {};
      },
    });
    return { latest: () => handles[handles.length - 1] };
  };

  it('runs a re-open asked for elsewhere in the flyout as a click, loading until the refetch finishes', async () => {
    const { latest } = renderWithHandle('closed');

    act(() => latest().changeStatus('open'));

    expect(mockSetInvestigationStatus).toHaveBeenCalledWith(
      { investigationId: 'conv-1', body: { status: 'open' } },
      expect.anything()
    );
    expect(screen.getByTestId('statusLoading')).toBeInTheDocument();
    expect(latest().isChanging).toBe(true);
    await act(async () => finishRefetch());
    expect(screen.queryByTestId('statusLoading')).not.toBeInTheDocument();
    expect(latest().isChanging).toBe(false);
  });

  it('ignores a change asked for elsewhere while the last one is still being read back', async () => {
    const { latest } = renderWithHandle('closed');
    act(() => latest().changeStatus('open'));

    act(() => latest().changeStatus('open'));

    expect(mockSetInvestigationStatus).toHaveBeenCalledTimes(1);
    expect(mockAddSuccess).toHaveBeenCalledTimes(1);
    await act(async () => finishRefetch());
  });

  it('stays loading after a close until the refetch finishes', async () => {
    renderToggle({ status: 'open' });

    fireEvent.click(screen.getByText('toggle'));
    fireEvent.click(screen.getByText('confirm close'));

    expect(screen.getByTestId('statusLoading')).toBeInTheDocument();
    await act(async () => finishRefetch());
    expect(screen.queryByTestId('statusLoading')).not.toBeInTheDocument();
  });

  it('is not loading when there is nothing to refetch', () => {
    renderToggle({ status: 'closed', refetch: undefined });

    fireEvent.click(screen.getByText('reopen'));

    expect(screen.queryByTestId('statusLoading')).not.toBeInTheDocument();
  });

  it('does not update after unmount when the refetch finishes late', async () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
    const { unmount } = renderToggle({ status: 'closed' });
    fireEvent.click(screen.getByText('reopen'));

    unmount();
    await act(async () => finishRefetch());

    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });
});
