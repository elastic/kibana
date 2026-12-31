/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { Router } from '@kbn/shared-ux-router';
import { createMemoryHistory } from 'history';
import { copyToClipboard } from '@elastic/eui';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import type { InvestigationSummary } from '@kbn/agentic-investigations-plugin/common';
import { InvestigationCardActions } from './investigation_card_actions';

const openChat = jest.fn();
const getChatHref = jest.fn(
  (id: string, agentId?: string) => `/mock/chat/${agentId ?? 'none'}/${id}`
);
const addSuccess = jest.fn();
const addError = jest.fn();
const httpDelete = jest.fn();
const investigationsFetch = jest.fn();
const setInvestigationStatus = jest.fn();
let isAgentBuilderAdmin = true;
let canManageInvestigations = true;

jest.mock('@kbn/agentic-investigations-plugin/public', () => ({
  useOpenInChat: () => ({ getChatHref, openChat }),
  useCanManageInvestigations: () => canManageInvestigations,
  useSetInvestigationStatus: () => ({ mutateAsync: setInvestigationStatus }),
  EscalationModalBoundary: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  // Stands in for the flyout's connected modal, which has its own tests.
  LazyConnectedCloseInvestigationModal: ({
    investigation: closing,
    onClose,
  }: {
    investigation: { id: string; conversationId?: string };
    onClose: () => void;
  }) => (
    <div data-test-subj="mockCloseInvestigationModal">
      <span data-test-subj="mockCloseInvestigationModalId">
        {closing.conversationId ?? closing.id}
      </span>
      <button type="button" data-test-subj="mockCloseInvestigationModalDismiss" onClick={onClose} />
    </div>
  ),
}));

jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: () => ({
    services: {
      application: { capabilities: { agentBuilder: { isAdmin: isAgentBuilderAdmin } } },
      http: { delete: httpDelete },
      nightshiftInvestigations: { investigationsClient: { fetch: investigationsFetch } },
      notifications: { toasts: { addSuccess, addError } },
    },
  }),
}));

jest.mock('@elastic/eui', () => {
  const actual = jest.requireActual('@elastic/eui');
  return {
    ...actual,
    copyToClipboard: jest.fn(() => true),
  };
});

const investigation: InvestigationSummary = {
  id: 'investigation-1',
  title: 'Checkout errors',
  title_pending: false,
  created_at: '2026-09-11T09:00:00.000Z',
  updated_at: '2026-09-11T09:00:00.000Z',
  agent_id: 'nightshift.investigation',
  metadata: { status: 'open', severity: 'critical', summary: 'Checkout errors are elevated' },
  in_progress: false,
  subjects: [],
};

const closedInvestigation: InvestigationSummary = {
  ...investigation,
  metadata: { ...investigation.metadata, status: 'closed' },
};

let queryClient: QueryClient;

const renderActions = (
  assignees?: React.ReactNode,
  initialPath = '/',
  summary: InvestigationSummary = investigation
) => {
  const history = createMemoryHistory({ initialEntries: [initialPath] });
  render(
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        <Router history={history}>
          <InvestigationCardActions investigation={summary} assignees={assignees} />
        </Router>
      </I18nProvider>
    </QueryClientProvider>
  );
  return history;
};

const confirmDelete = () => {
  fireEvent.click(screen.getByTestId('nightshiftInvestigationCardActions'));
  fireEvent.click(screen.getByTestId('nightshiftInvestigationCardDelete'));
  fireEvent.click(screen.getByTestId('confirmModalConfirmButton'));
};

describe('InvestigationCardActions', () => {
  beforeEach(() => {
    queryClient = new QueryClient();
    openChat.mockReset();
    getChatHref.mockClear();
    addSuccess.mockReset();
    addError.mockReset();
    httpDelete.mockReset().mockResolvedValue({ success: true });
    investigationsFetch.mockReset().mockResolvedValue({ investigation_id: 'investigation-1' });
    setInvestigationStatus.mockReset().mockResolvedValue({});
    isAgentBuilderAdmin = true;
    canManageInvestigations = true;
    (copyToClipboard as jest.Mock).mockReturnValue(true);
  });

  it('opens the investigation chat when the robot control is clicked', () => {
    renderActions();

    fireEvent.click(screen.getByTestId('nightshiftInvestigationCardOpenInChat'));

    expect(openChat).toHaveBeenCalledWith('investigation-1', 'nightshift.investigation');
  });

  it('lets clicks on open in chat and delete confirm reach window with their click tags', async () => {
    const actions: Array<string | null> = [];
    const onWindowClick = (event: MouseEvent) =>
      actions.push(
        (event.target as Element).closest('[data-ebt-action]')?.getAttribute('data-ebt-action') ??
          null
      );
    window.addEventListener('click', onWindowClick);
    renderActions();

    fireEvent.click(screen.getByTestId('nightshiftInvestigationCardOpenInChat'));
    fireEvent.click(screen.getByTestId('nightshiftInvestigationCardActions'));
    fireEvent.click(screen.getByTestId('nightshiftInvestigationCardDelete'));
    fireEvent.click(screen.getByTestId('confirmModalConfirmButton'));
    window.removeEventListener('click', onWindowClick);

    expect(actions.filter(Boolean)).toEqual([
      'openInChat',
      'deleteInvestigation',
      'confirmDeleteInvestigation',
    ]);
    await waitFor(() => expect(httpDelete).toHaveBeenCalled());
  });

  it('shows the assignees before the other actions', () => {
    renderActions(<span data-test-subj="assigneesControl" />);

    expect(screen.getByTestId('nightshiftInvestigationCardAssignees')).toContainElement(
      screen.getByTestId('assigneesControl')
    );
    expect(
      screen
        .getAllByTestId(/^nightshiftInvestigationCard(Assignees|OpenInChat|Actions)$/)
        .map((element) => element.getAttribute('data-test-subj'))
    ).toEqual([
      'nightshiftInvestigationCardAssignees',
      'nightshiftInvestigationCardOpenInChat',
      'nightshiftInvestigationCardActions',
    ]);
  });

  it('leaves the assignees out when none are given', () => {
    renderActions();

    expect(screen.queryByTestId('nightshiftInvestigationCardAssignees')).not.toBeInTheDocument();
  });

  it('copies the Nightshift flyout share URL from the overflow menu', () => {
    renderActions();

    fireEvent.click(screen.getByTestId('nightshiftInvestigationCardActions'));
    fireEvent.click(screen.getByTestId('nightshiftInvestigationCardCopyLink'));

    expect(copyToClipboard).toHaveBeenCalledWith(
      expect.stringContaining('investigationId=investigation-1')
    );
    expect(addSuccess).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Copied link to clipboard' })
    );
  });

  it('deletes the investigation conversation after confirmation and refreshes the lists', async () => {
    const invalidateQueries = jest.spyOn(queryClient, 'invalidateQueries');
    renderActions();

    fireEvent.click(screen.getByTestId('nightshiftInvestigationCardActions'));
    fireEvent.click(screen.getByTestId('nightshiftInvestigationCardDelete'));
    expect(httpDelete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('confirmModalConfirmButton'));

    await waitFor(() =>
      expect(addSuccess).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Investigation deleted' })
      )
    );
    expect(httpDelete).toHaveBeenCalledWith('/api/agent_builder/conversations/investigation-1', {
      version: '2023-10-31',
    });
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ['nightshift.investigations'] });
  });

  it('shows an error toast when the delete fails', async () => {
    const error = new Error('Not found');
    httpDelete.mockRejectedValue(error);
    renderActions();

    fireEvent.click(screen.getByTestId('nightshiftInvestigationCardActions'));
    fireEvent.click(screen.getByTestId('nightshiftInvestigationCardDelete'));
    fireEvent.click(screen.getByTestId('confirmModalConfirmButton'));

    await waitFor(() =>
      expect(addError).toHaveBeenCalledWith(
        error,
        expect.objectContaining({ title: 'Could not delete the investigation' })
      )
    );
    expect(addSuccess).not.toHaveBeenCalled();
  });

  it('clears the selected investigation from the URL before the delete resolves', async () => {
    let resolveDelete: (value: { success: boolean }) => void = () => {};
    httpDelete.mockReturnValue(
      new Promise((resolve) => {
        resolveDelete = resolve;
      })
    );
    const history = renderActions(
      undefined,
      '/?severity=critical&investigationId=investigation-1&query=checkout'
    );

    confirmDelete();

    await waitFor(() => expect(httpDelete).toHaveBeenCalled());
    const params = new URLSearchParams(history.location.search);
    expect(params.has('investigationId')).toBe(false);
    expect(params.get('severity')).toBe('critical');
    expect(params.get('query')).toBe('checkout');

    resolveDelete({ success: true });
    await waitFor(() => expect(addSuccess).toHaveBeenCalled());
    expect(new URLSearchParams(history.location.search).has('investigationId')).toBe(false);
  });

  it('leaves the URL untouched when another investigation is selected', async () => {
    const history = renderActions(undefined, '/?investigationId=investigation-2');
    const replace = jest.spyOn(history, 'replace');

    confirmDelete();

    await waitFor(() => expect(addSuccess).toHaveBeenCalled());
    expect(replace).not.toHaveBeenCalled();
    expect(history.location.search).toBe('?investigationId=investigation-2');
  });

  it('leaves the URL untouched when no investigation is selected', async () => {
    const history = renderActions(undefined, '/?severity=critical');
    const replace = jest.spyOn(history, 'replace');

    confirmDelete();

    await waitFor(() => expect(addSuccess).toHaveBeenCalled());
    expect(replace).not.toHaveBeenCalled();
  });

  it('restores the selected investigation in the URL when the delete fails', async () => {
    httpDelete.mockRejectedValue(new Error('boom'));
    const history = renderActions(undefined, '/?severity=critical&investigationId=investigation-1');

    confirmDelete();

    await waitFor(() => expect(addError).toHaveBeenCalled());
    const params = new URLSearchParams(history.location.search);
    expect(params.get('investigationId')).toBe('investigation-1');
    expect(params.get('severity')).toBe('critical');
  });

  it('hides Delete from users who are not Agent Builder admins', () => {
    isAgentBuilderAdmin = false;
    renderActions();

    fireEvent.click(screen.getByTestId('nightshiftInvestigationCardActions'));

    expect(screen.getByTestId('nightshiftInvestigationCardCopyLink')).toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftInvestigationCardDelete')).not.toBeInTheDocument();
  });

  it.each([
    ['an open investigation', investigation, 'Close', 'Open'],
    ['a closed investigation', closedInvestigation, 'Open', 'Close'],
  ])('on %s, offers only %s', (_name, summary, offered, hidden) => {
    renderActions(undefined, undefined, summary);

    fireEvent.click(screen.getByTestId('nightshiftInvestigationCardActions'));

    expect(screen.getByTestId(`nightshiftInvestigationCard${offered}`)).toBeInTheDocument();
    expect(screen.queryByTestId(`nightshiftInvestigationCard${hidden}`)).not.toBeInTheDocument();
  });

  it('opens the flyout close confirmation for the investigation, then refreshes the lists', () => {
    const invalidateQueries = jest.spyOn(queryClient, 'invalidateQueries');
    renderActions();

    fireEvent.click(screen.getByTestId('nightshiftInvestigationCardActions'));
    fireEvent.click(screen.getByTestId('nightshiftInvestigationCardClose'));

    expect(screen.getByTestId('mockCloseInvestigationModalId')).toHaveTextContent(
      'investigation-1'
    );
    expect(setInvestigationStatus).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('mockCloseInvestigationModalDismiss'));

    expect(screen.queryByTestId('mockCloseInvestigationModal')).not.toBeInTheDocument();
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ['nightshift.investigations'] });
  });

  it('reopens a closed investigation without a confirmation and refreshes the lists', async () => {
    const invalidateQueries = jest.spyOn(queryClient, 'invalidateQueries');
    renderActions(undefined, undefined, closedInvestigation);

    fireEvent.click(screen.getByTestId('nightshiftInvestigationCardActions'));
    fireEvent.click(screen.getByTestId('nightshiftInvestigationCardOpen'));

    await waitFor(() =>
      expect(addSuccess).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Investigation reopened' })
      )
    );
    expect(setInvestigationStatus).toHaveBeenCalledWith({
      investigationId: 'investigation-1',
      body: { status: 'open' },
    });
    expect(screen.queryByTestId('mockCloseInvestigationModal')).not.toBeInTheDocument();
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ['nightshift.investigations'] });
  });

  it('shows an error toast when reopening fails', async () => {
    const error = new Error('Forbidden');
    setInvestigationStatus.mockRejectedValue(error);
    renderActions(undefined, undefined, closedInvestigation);

    fireEvent.click(screen.getByTestId('nightshiftInvestigationCardActions'));
    fireEvent.click(screen.getByTestId('nightshiftInvestigationCardOpen'));

    await waitFor(() =>
      expect(addError).toHaveBeenCalledWith(
        error,
        expect.objectContaining({ title: 'Could not reopen the investigation' })
      )
    );
    expect(addSuccess).not.toHaveBeenCalled();
  });

  it('hides Close and Open from users who cannot manage investigations', () => {
    canManageInvestigations = false;
    renderActions();

    fireEvent.click(screen.getByTestId('nightshiftInvestigationCardActions'));
    expect(screen.queryByTestId('nightshiftInvestigationCardClose')).not.toBeInTheDocument();
    cleanup();

    renderActions(undefined, undefined, closedInvestigation);
    fireEvent.click(screen.getByTestId('nightshiftInvestigationCardActions'));
    expect(screen.queryByTestId('nightshiftInvestigationCardOpen')).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftInvestigationCardCopyLink')).toBeInTheDocument();
  });
  it('offers a retry instead of assigning and chatting on a run that recorded nothing', async () => {
    renderActions(<span>assignees</span>, '/', {
      ...investigation,
      metadata: { status: 'open' },
      last_run_status: 'failed',
    });

    expect(screen.queryByTestId('nightshiftInvestigationCardOpenInChat')).not.toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftInvestigationCardAssignees')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('nightshiftInvestigationCardRetry'));

    await waitFor(() =>
      expect(investigationsFetch).toHaveBeenCalledWith(
        'POST /internal/nightshift/investigations/{id}/_retry',
        expect.objectContaining({ params: { path: { id: 'investigation-1' } } })
      )
    );
  });
});
