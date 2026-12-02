/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { Router } from '@kbn/shared-ux-router';
import { createMemoryHistory } from 'history';
import type { MemoryHistory } from 'history';
import type { TrailListResponse, TrailSummary } from '@kbn/alertzero-common';
import { PROPOSALS_UI_CAPABILITY_SHOW } from '@kbn/proposals-common';
import { useTrailSummary, useTrails } from '../../hooks/use_trails_api';
import { TrailsPage } from './trails_page';

jest.mock('../../hooks/use_trails_api');
jest.mock('./trail_flyout', () => ({
  TrailFlyout: ({
    batchExecutionId,
    alertId,
    openedFromProposalId,
    view,
    pinnedAlertId,
    onlyPath,
    onClose,
    onViewChange,
    onPinChange,
    onOnlyPathChange,
  }: {
    batchExecutionId?: string;
    alertId?: string;
    openedFromProposalId?: string;
    view: 'summary' | 'graph';
    pinnedAlertId?: string;
    onlyPath: boolean;
    onClose: () => void;
    onViewChange: (next: 'summary' | 'graph') => void;
    onPinChange: (alertId: string | undefined, batchExecutionId: string) => void;
    onOnlyPathChange: (onlyPath: boolean) => void;
  }) => (
    <div
      data-test-subj="trailFlyoutStub"
      data-trail={batchExecutionId}
      data-alert={alertId}
      data-proposal={openedFromProposalId}
      data-view={view}
      data-pin={pinnedAlertId}
      data-only={String(onlyPath)}
    >
      <button
        data-test-subj="trailFlyoutStubPin"
        onClick={() => onPinChange('pinned-2', 'resolved-batch')}
      />
      <button
        data-test-subj="trailFlyoutStubUnpin"
        onClick={() => onPinChange(undefined, 'resolved-batch')}
      />
      <button data-test-subj="trailFlyoutStubOnly" onClick={() => onOnlyPathChange(!onlyPath)} />
      <button data-test-subj="trailFlyoutStubClose" onClick={onClose} />
      <button data-test-subj="trailFlyoutStubGraph" onClick={() => onViewChange('graph')} />
      <button data-test-subj="trailFlyoutStubSummary" onClick={() => onViewChange('summary')} />
    </div>
  ),
}));
jest.mock('../../hooks/use_alertzero_doc_title', () => ({ useAlertZeroDocTitle: jest.fn() }));

const mockUseTrails = useTrails as jest.Mock;
const mockUseTrailSummary = useTrailSummary as jest.Mock;

const summary: TrailSummary = {
  range: '24h',
  unit: 'alerts',
  truePositive: 1,
  falsePositive: 2,
  inconclusive: 3,
  failed: 4,
  pendingProposals: 5,
};

const list: TrailListResponse = {
  items: [
    {
      batchExecutionId: 'exec-1',
      startedAt: '2026-11-20T10:00:00.000Z',
      status: 'completed',
      ruleName: 'Suspicious Login',
      alertCount: 2,
    },
  ],
  total: 45,
  page: 1,
  perPage: 20,
};

const services = (canReadProposals: boolean) => ({
  uiSettings: { get: () => 'UTC' },
  application: {
    capabilities: { proposals: { [PROPOSALS_UI_CAPABILITY_SHOW]: canReadProposals } },
  },
});

const renderPage = (
  initialEntry = '/trails',
  renderFlyout?: React.ComponentProps<typeof TrailsPage>['renderFlyout'],
  canReadProposals = true
): { history: MemoryHistory } => {
  const history = createMemoryHistory({ initialEntries: [initialEntry] });
  render(
    <KibanaContextProvider services={services(canReadProposals)}>
      <I18nProvider>
        <EuiProvider>
          <Router history={history}>
            <TrailsPage renderFlyout={renderFlyout} />
          </Router>
        </EuiProvider>
      </I18nProvider>
    </KibanaContextProvider>
  );
  return { history };
};

beforeEach(() => {
  jest.clearAllMocks();
  mockUseTrailSummary.mockReturnValue({ data: summary, isLoading: false, error: null });
  mockUseTrails.mockReturnValue({ data: list, isLoading: false, error: null });
});

describe('trails_page', () => {
  it('renders the title, the panel and the list', () => {
    renderPage();

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Trails');
    expect(screen.getByTestId('trailRangeSelector')).toBeVisible();
    expect(screen.getByTestId('trailListRow-exec-1')).toBeVisible();
    expect(mockUseTrails).toHaveBeenCalledWith({ range: '24h', page: 1, perPage: 20 });
  });

  it('renders the panel and list when the capability is present', () => {
    renderPage('/trails', undefined, true);

    expect(screen.queryByTestId('trailsProposalsPrivilegesGate')).not.toBeInTheDocument();
    expect(screen.getByTestId('trailRangePanel')).toBeVisible();
    expect(screen.getByTestId('trailList')).toBeVisible();
  });

  it('renders the missing privilege prompt and makes no requests when the proposals capability is missing', () => {
    const renderFlyout = jest.fn(() => <div data-test-subj="flyout" />);
    renderPage('/trails?trail=exec-1', renderFlyout, false);

    expect(screen.getByTestId('trailsProposalsPrivilegesGate')).toHaveTextContent(
      'Proposed Actions Read privilege'
    );
    expect(screen.queryByTestId('trailRangePanel')).not.toBeInTheDocument();
    expect(screen.queryByTestId('trailList')).not.toBeInTheDocument();
    expect(renderFlyout).not.toHaveBeenCalled();
    expect(mockUseTrails).not.toHaveBeenCalled();
    expect(mockUseTrailSummary).not.toHaveBeenCalled();
  });

  it('shows an error callout when the list request fails and still renders the panel', () => {
    mockUseTrails.mockReturnValue({ data: undefined, isLoading: false, error: new Error('boom') });
    renderPage();

    expect(screen.getByTestId('trailListError')).toBeVisible();
    expect(screen.getByTestId('trailRangeSelector')).toBeVisible();
    expect(screen.getByTestId('trailSummaryTile-truePositive')).toBeVisible();
  });

  it('reads the range and page from the URL', () => {
    renderPage('/trails?range=7d&page=3');

    expect(mockUseTrails).toHaveBeenCalledWith({ range: '7d', page: 3, perPage: 20 });
    expect(mockUseTrailSummary).toHaveBeenCalledWith('7d');
  });

  it('changing the range resets the page to 1', () => {
    const { history } = renderPage('/trails?range=7d&page=3');

    fireEvent.click(screen.getByRole('button', { name: 'Last 30 days' }));

    expect(history.location.pathname).toBe('/trails');
    expect(new URLSearchParams(history.location.search).get('range')).toBe('30d');
    expect(new URLSearchParams(history.location.search).has('page')).toBe(false);
    expect(mockUseTrails).toHaveBeenLastCalledWith({ range: '30d', page: 1, perPage: 20 });
  });

  describe('while the list holds the previous range', () => {
    // The hook keeps the previous rows on screen until the new range arrives (`isPreviousData`).
    const isLoadingList = () => document.querySelector('.euiBasicTable-loading') !== null;

    it('shows the loading state over the previous rows after a range switch', () => {
      mockUseTrails.mockImplementation(({ range }: { range: string }) => ({
        data: list,
        isLoading: false,
        isPreviousData: range !== '24h',
        error: null,
      }));
      renderPage('/trails');
      expect(isLoadingList()).toBe(false);

      fireEvent.click(screen.getByRole('button', { name: 'Last 7 days' }));

      expect(isLoadingList()).toBe(true);
      // The previous rows stay on screen under the loading cue.
      expect(screen.getByTestId('trailListRow-exec-1')).toBeVisible();
    });

    it('shows no loading state once the new range has arrived', () => {
      mockUseTrails.mockReturnValue({
        data: list,
        isLoading: false,
        isPreviousData: false,
        error: null,
      });
      renderPage('/trails?range=7d');

      expect(isLoadingList()).toBe(false);
    });
  });

  it('keeps an open trail when the range changes', () => {
    const { history } = renderPage('/trails?trail=exec-1&page=2');

    fireEvent.click(screen.getByRole('button', { name: 'Last 7 days' }));

    expect(history.location.search).toBe('?range=7d&trail=exec-1');
  });

  it('writes the page to the URL when the user pages', () => {
    const { history } = renderPage('/trails?range=7d');

    fireEvent.click(screen.getByTestId('pagination-button-1'));

    expect(history.location.search).toBe('?range=7d&page=2');
  });

  it('puts the selected batch execution id in the URL and drops a previous alert', () => {
    const { history } = renderPage('/trails?alert=alert-1');

    fireEvent.click(screen.getByTestId('trailListRow-exec-1'));

    expect(history.location.search).toBe('?trail=exec-1');
  });

  it('renders no flyout without trail or alert in the URL', () => {
    const renderFlyout = jest.fn(() => <div data-test-subj="flyout" />);
    renderPage('/trails', renderFlyout);

    expect(renderFlyout).not.toHaveBeenCalled();
    expect(screen.queryByTestId('flyout')).not.toBeInTheDocument();
  });

  it('renders the flyout for the trail or alert in the URL', () => {
    const renderFlyout = jest.fn(() => <div data-test-subj="flyout" />);
    renderPage('/trails?trail=exec-1&alert=alert-9', renderFlyout);

    expect(screen.getByTestId('flyout')).toBeInTheDocument();
    expect(renderFlyout).toHaveBeenCalledWith(
      expect.objectContaining({ batchExecutionId: 'exec-1', alertId: 'alert-9' })
    );
  });

  it('renders the flyout for an alert alone', () => {
    const renderFlyout = jest.fn(() => <div data-test-subj="flyout" />);
    renderPage('/trails?alert=alert-9', renderFlyout);

    expect(renderFlyout).toHaveBeenCalledWith(
      expect.objectContaining({ batchExecutionId: undefined, alertId: 'alert-9' })
    );
  });

  it('trails_page renders TrailFlyout when the URL has trail or alert', () => {
    const { history } = renderPage('/trails?trail=exec-1&alert=alert-9');

    const flyout = screen.getByTestId('trailFlyoutStub');
    expect(flyout).toHaveAttribute('data-trail', 'exec-1');
    expect(flyout).toHaveAttribute('data-alert', 'alert-9');

    fireEvent.click(screen.getByTestId('trailFlyoutStubClose'));
    expect(history.location.search).toBe('');
    expect(screen.queryByTestId('trailFlyoutStub')).not.toBeInTheDocument();
  });

  it('renders TrailFlyout for an alert alone and not without trail or alert', () => {
    const first = renderPage('/trails?alert=alert-9');
    expect(screen.getByTestId('trailFlyoutStub')).toHaveAttribute('data-alert', 'alert-9');
    act(() => first.history.push('/trails'));
    expect(screen.queryByTestId('trailFlyoutStub')).not.toBeInTheDocument();
  });

  describe('the flyout view', () => {
    it('opens on the summary and gives the flyout the view of the URL', () => {
      renderPage('/trails?trail=exec-1');
      expect(screen.getByTestId('trailFlyoutStub')).toHaveAttribute('data-view', 'summary');
    });

    it('opens the graph for view=graph and falls back to the summary for view=bogus', () => {
      const first = renderPage('/trails?trail=exec-1&view=graph');
      expect(screen.getByTestId('trailFlyoutStub')).toHaveAttribute('data-view', 'graph');
      act(() => first.history.push('/trails?trail=exec-1&view=bogus'));
      expect(screen.getByTestId('trailFlyoutStub')).toHaveAttribute('data-view', 'summary');
    });

    it('passes view and onViewChange to an injected renderFlyout', () => {
      const renderFlyout = jest.fn(({ onViewChange }: { onViewChange: (v: 'graph') => void }) => (
        <button data-test-subj="flyout" onClick={() => onViewChange('graph')} />
      ));
      const { history } = renderPage('/trails?trail=exec-1', renderFlyout);

      expect(renderFlyout).toHaveBeenCalledWith(
        expect.objectContaining({ view: 'summary', onViewChange: expect.any(Function) })
      );
      fireEvent.click(screen.getByTestId('flyout'));
      expect(history.location.search).toBe('?trail=exec-1&view=graph');
    });

    it('pushes view=graph to the URL when the tab changes, keeping the rest of the state', () => {
      const { history } = renderPage('/trails?range=7d&page=2&trail=exec-1&alert=alert-9');
      const lengthBefore = history.length;

      fireEvent.click(screen.getByTestId('trailFlyoutStubGraph'));

      expect(history.location.search).toBe(
        '?range=7d&page=2&trail=exec-1&alert=alert-9&view=graph'
      );
      expect(history.length).toBe(lengthBefore + 1);
      expect(screen.getByTestId('trailFlyoutStub')).toHaveAttribute('data-view', 'graph');
    });

    it('drops view=graph from the URL when the summary tab is chosen', () => {
      const { history } = renderPage('/trails?trail=exec-1&view=graph');

      fireEvent.click(screen.getByTestId('trailFlyoutStubSummary'));

      expect(history.location.search).toBe('?trail=exec-1');
    });

    it('drops view when the flyout closes', () => {
      const { history } = renderPage('/trails?range=7d&trail=exec-1&view=graph');

      fireEvent.click(screen.getByTestId('trailFlyoutStubClose'));

      expect(history.location.search).toBe('?range=7d');
    });

    it('opens a trail on the summary when the URL held a view=graph with no trail open', () => {
      const { history } = renderPage('/trails?view=graph');

      fireEvent.click(screen.getByTestId('trailListRow-exec-1'));

      expect(history.location.search).toBe('?trail=exec-1');
      expect(screen.getByTestId('trailFlyoutStub')).toHaveAttribute('data-view', 'summary');
    });

    it('keeps the chosen view when another trail is opened from the list', () => {
      const { history } = renderPage('/trails?trail=exec-0&view=graph');

      fireEvent.click(screen.getByTestId('trailListRow-exec-1'));

      expect(history.location.search).toBe('?trail=exec-1&view=graph');
    });
  });

  it('keeps an injected renderFlyout in place of TrailFlyout', () => {
    renderPage('/trails?trail=exec-1', () => <div data-test-subj="flyout" />);

    expect(screen.getByTestId('flyout')).toBeInTheDocument();
    expect(screen.queryByTestId('trailFlyoutStub')).not.toBeInTheDocument();
  });

  it('clears trail and alert from the URL when the flyout closes', () => {
    const renderFlyout = ({ onClose }: { onClose: () => void }) => (
      <button data-test-subj="closeFlyout" onClick={onClose}>
        close
      </button>
    );
    const { history } = renderPage(
      '/trails?range=7d&page=2&trail=exec-1&alert=alert-9',
      renderFlyout
    );

    fireEvent.click(within(document.body).getByTestId('closeFlyout'));

    expect(history.location.search).toBe('?range=7d&page=2');
    expect(screen.queryByTestId('closeFlyout')).not.toBeInTheDocument();
  });

  describe('the pinned alert', () => {
    const flyout = () => screen.getByTestId('trailFlyoutStub');

    it('pins the alert of an alert trail by default, and lets pin override it', () => {
      const first = renderPage('/trails?alert=alert-1');
      expect(flyout()).toHaveAttribute('data-pin', 'alert-1');
      act(() => first.history.push('/trails?alert=alert-1&pin=alert-2'));
      expect(flyout()).toHaveAttribute('data-pin', 'alert-2');
    });

    it('is not pinned on a run trail without pin', () => {
      renderPage('/trails?trail=exec-1');
      expect(flyout()).not.toHaveAttribute('data-pin');
      expect(flyout()).toHaveAttribute('data-only', 'false');
    });

    it('reads pin and only of a run trail, and drops them without an open trail', () => {
      const first = renderPage('/trails?trail=exec-1&pin=alert-2&only=1');
      expect(flyout()).toHaveAttribute('data-pin', 'alert-2');
      expect(flyout()).toHaveAttribute('data-only', 'true');
      act(() => first.history.push('/trails?pin=alert-2&only=1'));
      expect(screen.queryByTestId('trailFlyoutStub')).not.toBeInTheDocument();
    });

    it('pushes pin to the URL of a run trail, keeping the rest, and Back and Forward step through it', () => {
      const { history } = renderPage('/trails?range=7d&page=2&trail=exec-1&view=graph');
      const lengthBefore = history.length;

      fireEvent.click(screen.getByTestId('trailFlyoutStubPin'));

      expect(history.location.search).toBe('?range=7d&page=2&trail=exec-1&pin=pinned-2&view=graph');
      expect(history.length).toBe(lengthBefore + 1);
      expect(flyout()).toHaveAttribute('data-pin', 'pinned-2');

      act(() => history.goBack());
      expect(flyout()).not.toHaveAttribute('data-pin');
      expect(history.location.search).toBe('?range=7d&page=2&trail=exec-1&view=graph');

      act(() => history.goForward());
      expect(flyout()).toHaveAttribute('data-pin', 'pinned-2');
    });

    it('pins from an alert trail by switching to the run it resolved to', () => {
      const { history } = renderPage('/trails?alert=alert-1&view=graph');

      fireEvent.click(screen.getByTestId('trailFlyoutStubPin'));

      expect(history.location.search).toBe('?trail=resolved-batch&pin=pinned-2&view=graph');
      expect(flyout()).toHaveAttribute('data-trail', 'resolved-batch');
      expect(flyout()).not.toHaveAttribute('data-alert');
      expect(flyout()).toHaveAttribute('data-pin', 'pinned-2');
    });

    it('unpins an alert trail by opening the run it resolved to, keeping view, range and page', () => {
      const { history } = renderPage('/trails?range=7d&page=2&alert=alert-1&only=1&view=graph');
      const lengthBefore = history.length;

      fireEvent.click(screen.getByTestId('trailFlyoutStubUnpin'));

      expect(history.location.search).toBe('?range=7d&page=2&trail=resolved-batch&view=graph');
      expect(history.length).toBe(lengthBefore + 1);
      expect(flyout()).not.toHaveAttribute('data-pin');
      expect(flyout()).toHaveAttribute('data-only', 'false');

      act(() => history.goBack());
      expect(flyout()).toHaveAttribute('data-pin', 'alert-1');
      expect(flyout()).toHaveAttribute('data-only', 'true');
    });

    it('unpins a run trail by removing pin and only', () => {
      const { history } = renderPage('/trails?trail=exec-1&pin=alert-2&only=1&view=graph');

      fireEvent.click(screen.getByTestId('trailFlyoutStubUnpin'));

      expect(history.location.search).toBe('?trail=exec-1&view=graph');
    });

    it('turns only on and off in the URL', () => {
      const { history } = renderPage('/trails?trail=exec-1&pin=alert-2');
      const lengthBefore = history.length;

      fireEvent.click(screen.getByTestId('trailFlyoutStubOnly'));
      expect(history.location.search).toBe('?trail=exec-1&pin=alert-2&only=1');
      expect(history.length).toBe(lengthBefore + 1);
      expect(flyout()).toHaveAttribute('data-only', 'true');

      fireEvent.click(screen.getByTestId('trailFlyoutStubOnly'));
      expect(history.location.search).toBe('?trail=exec-1&pin=alert-2');
    });

    it('drops pin and only when another trail is opened from the list or the flyout closes', () => {
      const first = renderPage('/trails?trail=exec-0&pin=alert-2&only=1&view=graph');
      fireEvent.click(screen.getByTestId('trailListRow-exec-1'));
      expect(first.history.location.search).toBe('?trail=exec-1&view=graph');

      act(() => first.history.push('/trails?trail=exec-0&pin=alert-2&only=1'));
      fireEvent.click(screen.getByTestId('trailFlyoutStubClose'));
      expect(first.history.location.search).toBe('');
    });

    it('passes the pin to an injected renderFlyout', () => {
      const renderFlyout = jest.fn(() => <div data-test-subj="flyout" />);
      renderPage('/trails?trail=exec-1&pin=alert-2&only=1', renderFlyout);

      expect(renderFlyout).toHaveBeenCalledWith(
        expect.objectContaining({
          pinnedAlertId: 'alert-2',
          onlyPath: true,
          onPinChange: expect.any(Function),
          onOnlyPathChange: expect.any(Function),
        })
      );
    });
  });

  describe('a trail opened from a proposal', () => {
    const flyout = () => screen.getByTestId('trailFlyoutStub');
    const FROM_PROPOSAL = '/trails?alert=alert-1&proposal=prop-1&view=graph';

    it('gives the flyout the proposal and pins nothing: the alert is only the lookup key', () => {
      renderPage(FROM_PROPOSAL);

      expect(flyout()).toHaveAttribute('data-alert', 'alert-1');
      expect(flyout()).toHaveAttribute('data-proposal', 'prop-1');
      expect(flyout()).not.toHaveAttribute('data-pin');
      expect(flyout()).toHaveAttribute('data-only', 'false');
    });

    it('still pins an explicit pin', () => {
      renderPage('/trails?alert=alert-1&proposal=prop-1&pin=alert-2');

      expect(flyout()).toHaveAttribute('data-pin', 'alert-2');
    });

    it('drops a proposal without an open trail', () => {
      renderPage('/trails?proposal=prop-1');

      expect(screen.queryByTestId('trailFlyoutStub')).not.toBeInTheDocument();
    });

    it('keeps the proposal when the view changes', () => {
      const { history } = renderPage(FROM_PROPOSAL);

      fireEvent.click(screen.getByTestId('trailFlyoutStubSummary'));

      expect(history.location.search).toBe('?alert=alert-1&proposal=prop-1');
      expect(flyout()).toHaveAttribute('data-proposal', 'prop-1');
    });

    it('pins from a row by switching to the run it resolved to, leaving the alert and the proposal', () => {
      const { history } = renderPage(FROM_PROPOSAL);

      fireEvent.click(screen.getByTestId('trailFlyoutStubPin'));

      expect(history.location.search).toBe('?trail=resolved-batch&pin=pinned-2&view=graph');
      expect(flyout()).not.toHaveAttribute('data-alert');
      expect(flyout()).not.toHaveAttribute('data-proposal');
      expect(flyout()).toHaveAttribute('data-pin', 'pinned-2');
    });

    it('drops the proposal when another trail is opened from the list or the flyout closes', () => {
      const first = renderPage(FROM_PROPOSAL);
      fireEvent.click(screen.getByTestId('trailListRow-exec-1'));
      expect(first.history.location.search).toBe('?trail=exec-1&view=graph');

      act(() => first.history.push(FROM_PROPOSAL));
      fireEvent.click(screen.getByTestId('trailFlyoutStubClose'));
      expect(first.history.location.search).toBe('');
    });

    it('passes the proposal to an injected renderFlyout', () => {
      const renderFlyout = jest.fn(() => <div data-test-subj="flyout" />);
      renderPage(FROM_PROPOSAL, renderFlyout);

      expect(renderFlyout).toHaveBeenCalledWith(
        expect.objectContaining({ openedFromProposalId: 'prop-1', pinnedAlertId: undefined })
      );
    });

    it('is pinned as before when the alert is opened without a proposal', () => {
      renderPage('/trails?alert=alert-1&view=graph');

      expect(flyout()).toHaveAttribute('data-pin', 'alert-1');
      expect(flyout()).not.toHaveAttribute('data-proposal');
    });
  });
});
