/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import type { TrailListItem, TrailListResponse } from '@kbn/alertzero-common';
import { TrailList } from './trail_list';

const item = (overrides: Partial<TrailListItem> = {}): TrailListItem => ({
  batchExecutionId: 'exec-1',
  startedAt: '2026-11-20T10:00:00.000Z',
  status: 'completed',
  ruleName: 'Suspicious Login',
  alertCount: 12,
  verdictCounts: { true_positive: 2, false_positive: 9, inconclusive: 1 },
  ...overrides,
});

const response = (items: TrailListItem[], total = items.length): TrailListResponse => ({
  items,
  total,
  page: 1,
  perPage: 20,
});

const renderList = (props: Partial<React.ComponentProps<typeof TrailList>> = {}) => {
  const onSelect = jest.fn();
  const onPageChange = jest.fn();
  const utils = render(
    <KibanaContextProvider services={{ uiSettings: { get: () => 'UTC' } }}>
      <I18nProvider>
        <EuiProvider>
          <TrailList
            data={response([item()])}
            isLoading={false}
            onSelect={onSelect}
            onPageChange={onPageChange}
            getTrailHref={(id) => `/app/alertzero/trails?trail=${id}`}
            {...props}
          />
        </EuiProvider>
      </I18nProvider>
    </KibanaContextProvider>
  );
  return { ...utils, onSelect, onPageChange };
};

describe('trail_list', () => {
  it('renders a row per item with rule, alert count and verdict counts', () => {
    renderList({
      data: response([
        item(),
        item({ batchExecutionId: 'exec-2', ruleName: 'Port Scan', alertCount: 3 }),
      ]),
    });

    const first = screen.getByTestId('trailListRow-exec-1');
    expect(within(first).getByTestId('trailRunRule-exec-1')).toHaveTextContent('Suspicious Login');
    expect(within(first).getByText('12')).toBeInTheDocument();
    expect(within(first).getByText('2 true positive')).toBeInTheDocument();
    expect(within(first).getByText('9 false positive')).toBeInTheDocument();
    expect(within(first).getByText('1 inconclusive')).toBeInTheDocument();
    expect(within(first).getByText('Completed')).toBeInTheDocument();
    expect(within(screen.getByTestId('trailListRow-exec-2')).getByText('Port Scan')).toBeVisible();
    expect(screen.getAllByRole('columnheader').map((header) => header.textContent)).toEqual([
      'Triage run',
      'Alerts',
      'Verdicts',
      'Status',
    ]);
    expect(screen.getByTestId('trailList')).toBeInTheDocument();
  });

  it('renders an em dash for a run without a rule name or alert count', () => {
    renderList({
      data: response([
        item({ ruleName: undefined, alertCount: undefined, verdictCounts: undefined }),
      ]),
    });

    const row = screen.getByTestId('trailListRow-exec-1');
    expect(within(row).getByTestId('trailRunRule-exec-1')).toHaveTextContent('—');
    expect(within(row).getByTestId('trailListAlertCount-exec-1')).toHaveTextContent('—');
    expect(within(row).getByTestId('trailListVerdicts-exec-1')).toHaveTextContent('—');
  });

  it('shows verdict badges only for counts above zero', () => {
    renderList({
      data: response([
        item({ verdictCounts: { true_positive: 4, false_positive: 0, no_verdict: 1 } }),
      ]),
    });

    const row = screen.getByTestId('trailListRow-exec-1');
    expect(within(row).getByText('4 true positive')).toBeInTheDocument();
    expect(within(row).getByText('1 no verdict')).toBeInTheDocument();
    expect(within(row).queryByText(/false positive/)).not.toBeInTheDocument();
    expect(within(row).queryByText(/inconclusive/)).not.toBeInTheDocument();
  });

  it('renders an em dash when all verdict counts are zero', () => {
    renderList({
      data: response([
        item({
          verdictCounts: { true_positive: 0, false_positive: 0, inconclusive: 0, no_verdict: 0 },
        }),
      ]),
    });

    const verdicts = screen.getByTestId('trailListVerdicts-exec-1');
    expect(verdicts).toHaveTextContent('—');
    expect(
      within(verdicts).queryByText(/true positive|false positive|inconclusive|no verdict/)
    ).toBe(null);
  });

  it('trail_list shows the start time as the primary text with the rule and a short run id beneath', () => {
    renderList({
      data: response([item({ batchExecutionId: 'abcdef12-3456-7890-abcd-ef1234567890' })]),
    });

    const id = 'abcdef12-3456-7890-abcd-ef1234567890';
    const link = screen.getByTestId(`trailListOpen-${id}`);
    expect(within(link).getByTestId(`trailRunTime-${id}`)).toHaveTextContent(/Nov 20, 2026/);
    expect(within(link).getByTestId(`trailRunTime-${id}`)).toHaveTextContent(/10:00/);
    expect(link).toHaveAttribute(
      'aria-label',
      expect.stringMatching(/Nov 20, 2026.*Suspicious Login/)
    );
    expect(link).not.toHaveTextContent('Suspicious Login');
    expect(screen.getByTestId(`trailRunRule-${id}`)).toHaveTextContent('Suspicious Login');
    expect(screen.getByTestId(`trailRunId-${id}`)).toHaveTextContent('abcdef12');
    expect(screen.getByTestId(`trailRunId-${id}`)).not.toHaveTextContent('abcdef12-');
  });

  it('shows the start time only once per row', () => {
    renderList();

    const row = screen.getByTestId('trailListRow-exec-1');
    expect(within(row).getAllByText(/Nov 20, 2026/)).toHaveLength(1);
  });

  it('trail_list shows the full execution id in the tooltip text', async () => {
    const id = 'abcdef12-3456-7890-abcd-ef1234567890';
    renderList({ data: response([item({ batchExecutionId: id })]) });

    fireEvent.mouseOver(screen.getByTestId(`trailRunId-${id}`));

    expect(await screen.findByText(id)).toBeInTheDocument();
  });

  it('two runs of the same rule are distinguishable', () => {
    renderList({
      data: response([
        item({ batchExecutionId: 'run-a-0000', startedAt: '2026-11-20T16:55:45.000Z' }),
        item({ batchExecutionId: 'run-b-0000', startedAt: '2026-11-20T16:39:40.000Z' }),
      ]),
    });

    const linkA = screen.getByTestId('trailListOpen-run-a-0000');
    const linkB = screen.getByTestId('trailListOpen-run-b-0000');
    expect(linkA.textContent).not.toBe(linkB.textContent);
    expect(linkA).toHaveTextContent(/4:55/);
    expect(linkB).toHaveTextContent(/4:39/);
    expect(screen.getByTestId('trailRunId-run-a-0000')).toHaveTextContent('run-a-00');
    expect(screen.getByTestId('trailRunId-run-b-0000')).toHaveTextContent('run-b-00');
  });

  it('trail_list shows the caption only when there are rows', () => {
    const { unmount } = renderList();
    expect(screen.getByTestId('trailsListCaption')).toHaveTextContent(
      'Each row is one triage run: a sweep triages the pending alerts of a rule in one batch. The same rule appears again when it is triaged in a later sweep.'
    );
    unmount();

    const empty = renderList({ data: response([], 0) });
    expect(screen.queryByTestId('trailsListCaption')).not.toBeInTheDocument();
    empty.unmount();

    renderList({ data: undefined, error: new Error('boom') });
    expect(screen.queryByTestId('trailsListCaption')).not.toBeInTheDocument();
  });

  it('trail_list hides the caption while the first page is loading', () => {
    renderList({ data: undefined, isLoading: true });

    expect(screen.getByTestId('trailList')).toBeInTheDocument();
    expect(screen.queryByTestId('trailsListCaption')).not.toBeInTheDocument();
  });

  it('two runs of the same rule started in the same minute are distinguishable by the seconds', () => {
    renderList({
      data: response([
        item({ batchExecutionId: 'run-a-0000', startedAt: '2026-11-20T16:39:40.000Z' }),
        item({ batchExecutionId: 'run-b-0000', startedAt: '2026-11-20T16:39:55.000Z' }),
      ]),
    });

    const textA = screen.getByTestId('trailRunTime-run-a-0000').textContent;
    const textB = screen.getByTestId('trailRunTime-run-b-0000').textContent;
    expect(textA).not.toBe(textB);
    expect(textA).toMatch(/4:39:40/);
    expect(textB).toMatch(/4:39:55/);
    expect(screen.getByTestId('trailListOpen-run-a-0000')).toHaveAttribute(
      'aria-label',
      expect.stringMatching(/4:39:40/)
    );
  });

  it('maps the execution status to a label and shows an unknown status verbatim', () => {
    renderList({
      data: response([
        item({ batchExecutionId: 'a', status: 'running' }),
        item({ batchExecutionId: 'b', status: 'timed_out' }),
        item({ batchExecutionId: 'c', status: 'skipped_for_now' }),
      ]),
    });

    expect(within(screen.getByTestId('trailListRow-a')).getByText('In progress')).toBeVisible();
    expect(within(screen.getByTestId('trailListRow-b')).getByText('Failed')).toBeVisible();
    expect(within(screen.getByTestId('trailListRow-c')).getByText('skipped_for_now')).toBeVisible();
  });

  it('renders an empty state for no items', () => {
    renderList({ data: response([], 0) });

    expect(screen.getByTestId('trailListEmpty')).toBeInTheDocument();
    expect(screen.getByText('No trails in this range')).toBeInTheDocument();
    expect(screen.queryByTestId('trailListError')).not.toBeInTheDocument();
    expect(screen.queryByTestId('trailList')).not.toBeInTheDocument();
  });

  it('renders a danger callout, not the empty state, when the request failed', () => {
    renderList({ data: undefined, error: new Error('boom') });

    expect(screen.getByTestId('trailListError')).toBeInTheDocument();
    expect(screen.queryByTestId('trailListEmpty')).not.toBeInTheDocument();
  });

  it('calls onSelect with the batch execution id when a row is activated', () => {
    const { onSelect } = renderList({
      data: response([item(), item({ batchExecutionId: 'exec-2' })]),
    });

    fireEvent.click(screen.getByTestId('trailListRow-exec-2'));

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith('exec-2');
  });

  it('calls onSelect once when the primary cell link is activated', () => {
    const { onSelect } = renderList();

    fireEvent.click(screen.getByTestId('trailListOpen-exec-1'));

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith('exec-1');
  });

  it('trail_list activates the row from the run link and keeps modified clicks for the browser', () => {
    const { onSelect } = renderList();
    const link = screen.getByTestId('trailListOpen-exec-1');

    expect(link).toHaveAttribute('href', '/app/alertzero/trails?trail=exec-1');
    fireEvent.click(link, { metaKey: true });
    fireEvent.click(link, { ctrlKey: true });
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('asks for the page the user picks', () => {
    const { onPageChange } = renderList({ data: response([item()], 45) });

    fireEvent.click(screen.getByTestId('pagination-button-1'));

    expect(onPageChange).toHaveBeenCalledWith(2);
  });
});
