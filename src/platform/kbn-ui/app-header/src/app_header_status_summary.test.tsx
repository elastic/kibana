/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import '@testing-library/jest-dom';
import { fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useEuiTheme } from '@elastic/eui';
import type { AppHeaderConfig, AppHeaderStatusSummary } from './types';
import { AppHeaderView } from './app_header';
import { APP_HEADER_TEST_SUBJECTS } from './test_subjects';

let mockApplicationBreakpoint: string | undefined;

jest.mock('@kbn/ui-chrome-layout', () => ({
  useCurrentChromeApplicationBreakpoint: () => mockApplicationBreakpoint,
}));

const AGENT_STATUS: AppHeaderStatusSummary = {
  total: 220,
  popoverTitle: 'Agent status',
  statuses: [
    { label: 'Healthy', count: 200, color: 'success', 'data-test-subj': 'healthy' },
    { label: 'Unhealthy', count: 3, color: 'warning', 'data-test-subj': 'unhealthy' },
    { label: 'Uninstalled', count: 5, color: 'danger', 'data-test-subj': 'uninstalled' },
    { label: 'Offline', count: 5, color: 'unknown', 'data-test-subj': 'offline' },
    { label: 'Updating', count: 10, color: 'neutral', 'data-test-subj': 'updating' },
    { label: 'Orphaned', count: 2, color: 'risk', 'data-test-subj': 'orphaned' },
  ],
};

const getRow = () => screen.getByTestId(APP_HEADER_TEST_SUBJECTS.statusSummary);
const getTrigger = () => screen.getByTestId(APP_HEADER_TEST_SUBJECTS.statusSummaryTotal);
const queryPopover = () => screen.queryByTestId(APP_HEADER_TEST_SUBJECTS.statusSummaryPopover);

const openPopover = async () => {
  fireEvent.click(getTrigger());
  return screen.findByTestId(APP_HEADER_TEST_SUBJECTS.statusSummaryPopover);
};

// Inline statuses render outside the popover portal, so the row only holds inline items.
const getInlineLabels = () =>
  within(getRow())
    .queryAllByRole('listitem')
    .map((item) => item.textContent);

describe('AppHeaderView status summary', () => {
  beforeEach(() => {
    mockApplicationBreakpoint = undefined;
  });

  it('shows the first three statuses inline and every status in the popover, in order', async () => {
    render(<AppHeaderView title="Agent policy" statusSummary={AGENT_STATUS} />);

    expect(getTrigger()).toHaveTextContent('Total 220');
    expect(getInlineLabels()).toEqual(['Healthy200', 'Unhealthy3', 'Uninstalled5']);

    const popover = await openPopover();
    expect(
      within(popover)
        .getAllByRole('listitem')
        .map((item) => item.textContent)
    ).toEqual(['Healthy200', 'Unhealthy3', 'Uninstalled5', 'Offline5', 'Updating10', 'Orphaned2']);
    expect(within(popover).getByTestId('orphaned')).toHaveTextContent('Orphaned2');
  });

  it('renders zero counts and fewer than three statuses as given', () => {
    render(
      <AppHeaderView
        title="Agent policy"
        statusSummary={{
          total: 7,
          popoverTitle: 'Agent status',
          statuses: [
            { label: 'Healthy', count: 7, color: 'success' },
            { label: 'Offline', count: 0, color: 'unknown' },
          ],
        }}
      />
    );

    expect(getInlineLabels()).toEqual(['Healthy7', 'Offline0']);
    expect(getTrigger()).toHaveTextContent('Total 7');
  });

  it('toggles the popover from the trigger and exposes its state', async () => {
    render(<AppHeaderView title="Agent policy" statusSummary={AGENT_STATUS} />);

    const trigger = getTrigger();
    expect(trigger).toHaveAttribute('aria-haspopup', 'dialog');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger.getAttribute('aria-label')).toBe('Total 220, Agent status');
    expect(trigger.getAttribute('aria-label')).toMatch(
      new RegExp(`^${trigger.textContent?.replace(/\s+/g, ' ').trim()}`)
    );

    const popover = await openPopover();
    expect(trigger).toHaveAttribute('aria-expanded', 'true');

    const titleId = popover.getAttribute('aria-labelledby');
    expect(titleId).toBeTruthy();
    expect(document.getElementById(titleId as string)).toHaveTextContent('Agent status');

    fireEvent.click(trigger);
    await waitFor(() => expect(queryPopover()).not.toBeInTheDocument());
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });

  // Escape, outside click, and focus return are owned by EuiPopover's focus trap, which EUI's
  // test environment stubs out, so they are not observable here.
  it('opens from the keyboard and not on hover', async () => {
    const user = userEvent.setup();
    render(<AppHeaderView title="Agent policy" statusSummary={AGENT_STATUS} />);

    await user.hover(getTrigger());
    expect(queryPopover()).not.toBeInTheDocument();

    getTrigger().focus();
    await user.keyboard('{Enter}');
    expect(
      await screen.findByTestId(APP_HEADER_TEST_SUBJECTS.statusSummaryPopover)
    ).toBeInTheDocument();
    expect(getTrigger()).toHaveAttribute('aria-expanded', 'true');

    await user.keyboard(' ');
    await waitFor(() => expect(queryPopover()).not.toBeInTheDocument());
  });

  it('formats the total and counts with grouping separators', async () => {
    render(
      <AppHeaderView
        title="Agent policy"
        statusSummary={{
          total: 12345,
          popoverTitle: 'Agent status',
          statuses: [{ label: 'Healthy', count: 1234, color: 'success' }],
        }}
      />
    );

    expect(getTrigger()).toHaveTextContent('Total 12,345');
    expect(getTrigger()).toHaveAttribute('aria-label', 'Total 12,345, Agent status');
    expect(getInlineLabels()).toEqual(['Healthy1,234']);

    const popover = await openPopover();
    expect(within(popover).getByText('12,345')).toBeInTheDocument();
    expect(within(popover).getByRole('listitem')).toHaveTextContent('Healthy1,234');
  });

  it('hides inline statuses at the xs breakpoint while the popover still works', async () => {
    mockApplicationBreakpoint = 'xs';

    render(<AppHeaderView title="Agent policy" statusSummary={AGENT_STATUS} />);

    expect(getInlineLabels()).toEqual([]);

    const popover = await openPopover();
    expect(within(popover).getAllByRole('listitem')).toHaveLength(6);
  });

  it('resolves status colors from the EUI severity palette', async () => {
    const { result } = renderHook(() => useEuiTheme());

    render(<AppHeaderView title="Agent policy" statusSummary={AGENT_STATUS} />);

    // `unknown` is not an EuiHealth named color, so it must arrive as the resolved CSS color.
    const popover = await openPopover();
    // Jest renders EuiIcon as a stub that exposes the received color as an attribute.
    const healthDot = within(popover)
      .getByTestId('offline')
      .querySelector('[data-euiicon-type="dot"]');
    expect(healthDot).toHaveAttribute('color', result.current.euiTheme.colors.severity.unknown);
  });

  it.each([
    ['description', { description: 'Policy description' }, APP_HEADER_TEST_SUBJECTS.description],
    [
      'metadata',
      { metadata: [{ type: 'text', label: 'Draft' }] },
      APP_HEADER_TEST_SUBJECTS.metadata,
    ],
  ] as const)('lets %s win over the status summary', (_, secondary, testSubj) => {
    // Invalid by type on purpose: covers JS consumers passing more than one secondary content.
    const config = { title: 'Agent policy', ...secondary, statusSummary: AGENT_STATUS };

    render(<AppHeaderView {...(config as unknown as AppHeaderConfig)} />);

    expect(screen.getByTestId(testSubj)).toBeInTheDocument();
    expect(
      screen.queryByTestId(APP_HEADER_TEST_SUBJECTS.statusSummaryTotal)
    ).not.toBeInTheDocument();
  });

  it('shows a header that only has a status summary', () => {
    render(<AppHeaderView statusSummary={AGENT_STATUS} />);

    expect(getTrigger()).toBeInTheDocument();
  });

  it('shows only the popover title and total when there are no statuses', async () => {
    render(
      <AppHeaderView
        title="Agent policy"
        statusSummary={{ total: 0, popoverTitle: 'Agent status', statuses: [] }}
      />
    );

    expect(getInlineLabels()).toEqual([]);

    const popover = await openPopover();
    expect(within(popover).getByText('Agent status')).toBeInTheDocument();
    expect(within(popover).queryByRole('separator')).not.toBeInTheDocument();
    expect(within(popover).queryByRole('list')).not.toBeInTheDocument();
  });
});
