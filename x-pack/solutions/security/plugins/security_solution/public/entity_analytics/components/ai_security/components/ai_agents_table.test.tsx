/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import type { AgentGroupRow } from '../types';
import { AiAgentsTable } from './ai_agents_table';

jest.mock('../../../../flyout_v2/use_flyout_api', () => ({
  useFlyoutApi: () => ({ openUserFlyout: jest.fn() }),
}));
jest.mock('../../../../common/components/formatted_date', () => ({
  FormattedRelativePreferenceDate: ({ value }: { value: string }) => <>{value}</>,
}));
jest.mock('../../home/entities_table/risk_score_cell', () => ({
  RiskScoreCell: () => null,
}));

const row = (key: string, openAlerts: number, lastSeen: string, mockOnly = false) =>
  ({
    key,
    kind: 'install',
    toolName: 'claude_code',
    userName: key,
    hostName: 'host',
    sources: [],
    lastSeen,
    counts: {},
    unattendedSessions: 0,
    machines: [],
    mockOnly,
    openAlerts,
    recentSevereAlerts: 0,
  }) as AgentGroupRow;

// In the order the page gives them: last seen newest first, mock after real.
const rows = [
  row('newest-none', 0, '2026-12-07T10:00:00Z'),
  row('two-a', 2, '2026-12-07T09:00:00Z'),
  row('most', 5, '2026-12-06T09:00:00Z'),
  row('two-b', 2, '2026-12-05T09:00:00Z'),
  row('mock-three', 3, '2026-12-07T11:00:00Z', true),
];

const rowOrder = () =>
  screen
    .getAllByTestId(/^aiAgentsTableRow-/)
    .map((element) => element.getAttribute('data-test-subj')?.replace('aiAgentsTableRow-', ''));

const renderTable = (alertsUnavailable = false) =>
  render(
    <AiAgentsTable
      rows={rows}
      loading={false}
      alertsUnavailable={alertsUnavailable}
      onOpenGroup={jest.fn()}
    />
  );

describe('AiAgentsTable default order', () => {
  it('opens with the most open alerts first, and equal counts in last-seen order', () => {
    renderTable();
    expect(rowOrder()).toEqual(['most', 'mock-three', 'two-a', 'two-b', 'newest-none']);
    expect(screen.getByRole('columnheader', { name: /Open alerts/ })).toHaveAttribute(
      'aria-sort',
      'descending'
    );
  });

  it('opens in last-seen order with no sort shown where alerts cannot be read', () => {
    renderTable(true);
    expect(rowOrder()).toEqual(['newest-none', 'two-a', 'most', 'two-b', 'mock-three']);
    expect(screen.getByRole('columnheader', { name: /Open alerts/ })).toHaveAttribute(
      'aria-sort',
      'none'
    );
  });
});
