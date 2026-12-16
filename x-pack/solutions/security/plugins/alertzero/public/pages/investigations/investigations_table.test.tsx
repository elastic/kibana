/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { EuiThemeProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { InvestigationsTable, type InvestigationsTableProps } from './investigations_table';
import type { InvestigationRow } from './to_investigation_row';

const row = (overrides: Partial<InvestigationRow>): InvestigationRow => ({
  id: 'conv-1',
  agentId: 'agent-1',
  title: 'Suspicious PowerShell on host-7',
  description: 'Encoded command ran',
  status: 'open',
  metadataStatus: 'open',
  severity: 'high',
  pendingProposals: [],
  pendingProposalCount: 0,
  createdAt: '2026-06-01T10:00:00.000Z',
  updatedAt: '2026-06-02T10:00:00.000Z',
  assignees: [],
  entities: [],
  runStatus: undefined,
  isAwaitingFirstResult: false,
  ...overrides,
});

const setup = (rows: InvestigationRow[], props: Partial<InvestigationsTableProps> = {}) => {
  const onToggleEntity = jest.fn();
  const onRetry = jest.fn();
  const onFilterBySeverity = jest.fn();

  render(
    <I18nProvider>
      <EuiThemeProvider>
        <InvestigationsTable
          rows={rows}
          total={rows.length}
          state={{ sortField: 'updated_at', sortOrder: 'desc', page: 1, perPage: 10 }}
          isLoading={false}
          canManage={false}
          canOpenDetails
          pendingRowIds={new Set()}
          onSortChange={jest.fn()}
          onPagingChange={jest.fn()}
          onOpenDetails={jest.fn()}
          getDetailsHref={({ id }) => `/details/${id}`}
          onStatusChange={jest.fn()}
          onSeverityChange={jest.fn()}
          onCopyLink={jest.fn()}
          onRetry={onRetry}
          getChatHref={() => undefined}
          renderAssignees={() => null}
          selectedSeverities={[]}
          onFilterBySeverity={onFilterBySeverity}
          selectedEntities={[]}
          onToggleEntity={onToggleEntity}
          onFilterByCategory={jest.fn()}
          selectedRows={[]}
          onSelectionChange={jest.fn()}
          {...props}
        />
      </EuiThemeProvider>
    </I18nProvider>
  );

  return { onToggleEntity, onFilterBySeverity, onRetry };
};

const columnHeaders = () =>
  screen.getAllByRole('columnheader').map(({ textContent }) => textContent?.trim());

describe('InvestigationsTable', () => {
  it('orders the columns: Scope after Investigation, Created next to Last updated', () => {
    setup([row({})]);

    expect(columnHeaders()).toEqual([
      'Investigation',
      'Scope',
      'Status',
      'Severity',
      'Pending proposals',
      'Created',
      'Last updated',
      'Assignee',
      'Actions',
    ]);
  });

  describe('retry', () => {
    it.each(['failed', 'incomplete'] as const)('retries a %s row for a manager', (runStatus) => {
      const failed = row({ runStatus });
      const { onRetry } = setup([failed], { canManage: true });

      fireEvent.click(screen.getByTestId('alertzeroInvestigationRetry-conv-1'));

      expect(onRetry).toHaveBeenCalledWith(failed);
    });

    it('offers no retry to a read-only user or on a row that did not fail', () => {
      setup([row({ runStatus: 'failed' })], { canManage: false });
      expect(screen.queryByTestId('alertzeroInvestigationRetry-conv-1')).toBeNull();
    });

    it('offers no retry on a row that did not fail', () => {
      setup([row({ runStatus: undefined })], { canManage: true });
      expect(screen.queryByTestId('alertzeroInvestigationRetry-conv-1')).toBeNull();
    });
  });

  describe('description', () => {
    it('shows the summary under the title on one truncated line', () => {
      setup([row({})]);

      const description = screen.getByTestId('alertzeroInvestigationDescription-conv-1');
      expect(description).toHaveTextContent('Encoded command ran');
      expect(description).toHaveClass('eui-textTruncate');
    });

    it('shows only the title for a row without a summary', () => {
      setup([row({ description: undefined })]);

      expect(screen.getByTestId('alertzeroInvestigationTitle-conv-1')).toBeInTheDocument();
      expect(screen.queryByTestId('alertzeroInvestigationDescription-conv-1')).toBeNull();
    });
  });

  describe('scope', () => {
    it('shows a dash and says there are no entities for a row without any', () => {
      setup([row({})]);

      const empty = screen.getByTestId('alertzeroInvestigationScope-conv-1-empty');
      expect(empty).toHaveTextContent('No entities');
      expect(within(empty).getByText('—')).toHaveAttribute('aria-hidden', 'true');
    });

    it('shows a single entity as a filter button, with no +N badge', () => {
      const { onToggleEntity } = setup([row({ entities: ['host-7'] })]);

      const badge = screen.getByTestId('alertzeroInvestigationScope-conv-1-0');
      expect(badge).toHaveTextContent('host-7');
      expect(badge).toHaveAccessibleName('Filter by entity: host-7');
      expect(screen.queryByTestId('alertzeroInvestigationScope-conv-1-more')).toBeNull();

      fireEvent.click(badge);
      expect(onToggleEntity).toHaveBeenCalledWith('host-7');
    });

    it('offers to remove the filter for an entity the queue is filtered to', () => {
      const { onToggleEntity } = setup([row({ entities: ['host-7'] })], {
        selectedEntities: ['host-7'],
      });

      const badge = screen.getByTestId('alertzeroInvestigationScope-conv-1-0');
      expect(badge).toHaveAccessibleName('Remove filter: host-7');

      fireEvent.click(badge);
      expect(onToggleEntity).toHaveBeenCalledWith('host-7');
    });

    it('lists the remaining entities in a popover behind a +N badge', async () => {
      const { onToggleEntity } = setup([row({ entities: ['host-7', 'jdoe', 'aws-prod'] })], {
        selectedEntities: ['aws-prod'],
      });

      const more = screen.getByTestId('alertzeroInvestigationScope-conv-1-more');
      expect(more).toHaveTextContent('+2');
      expect(more).toHaveAccessibleName('Show 2 more entities');
      expect(screen.queryByTestId('alertzeroInvestigationScope-conv-1-moreList')).toBeNull();

      fireEvent.click(more);
      const list = await screen.findByTestId('alertzeroInvestigationScope-conv-1-moreList');
      expect(within(list).getAllByRole('button')).toHaveLength(2);
      expect(within(list).getByText('jdoe').closest('button')).toHaveAccessibleName(
        'Filter by entity: jdoe'
      );
      expect(within(list).getByText('aws-prod').closest('button')).toHaveAccessibleName(
        'Remove filter: aws-prod'
      );
      // The popover has no title: the badges are all it holds.
      expect(within(list).queryByRole('heading')).toBeNull();

      fireEvent.click(within(list).getByText('jdoe'));
      expect(onToggleEntity).toHaveBeenCalledWith('jdoe');
      await waitFor(() =>
        expect(screen.queryByTestId('alertzeroInvestigationScope-conv-1-moreList')).toBeNull()
      );
    });
  });

  describe('last updated', () => {
    it('shows only the time for a row with nothing to say about its run', () => {
      setup([row({})]);

      const cell = screen.getByTestId('alertzeroInvestigationUpdated-conv-1');
      expect(cell).not.toHaveTextContent('·');
      expect(screen.queryByTestId('alertzeroInvestigationRunStatus-conv-1')).toBeNull();
    });

    it.each([
      ['investigating', 'Investigating'],
      ['failed', 'Failed'],
      ['incomplete', 'Incomplete'],
    ] as const)('shows the time, a hidden dot and the label for a %s run', (runStatus, label) => {
      setup([row({ runStatus })]);

      const cell = screen.getByTestId('alertzeroInvestigationUpdated-conv-1');
      expect(screen.getByTestId('alertzeroInvestigationRunStatus-conv-1')).toHaveTextContent(label);
      expect(cell).toHaveTextContent(new RegExp(`.+·\\s*${label}$`));
      expect(within(cell).getByText('·')).toHaveAttribute('aria-hidden', 'true');
    });

    it('shows only the label while a running investigation has no first result', () => {
      setup([row({ runStatus: 'investigating', isAwaitingFirstResult: true })]);

      expect(screen.getByTestId('alertzeroInvestigationUpdated-conv-1')).toHaveTextContent(
        /^Investigating$/
      );
    });

    it('offers no retry for a failed or incomplete run', () => {
      setup([row({ runStatus: 'failed' }), row({ id: 'conv-2', runStatus: 'incomplete' })]);

      expect(screen.queryByRole('button', { name: /retry/i })).toBeNull();
    });

    it('no longer marks a running investigation after its title', () => {
      setup([row({ runStatus: 'investigating' })]);

      expect(
        screen.getByTestId('alertzeroInvestigationTitle-conv-1').closest('td')
      ).not.toHaveTextContent('Investigating');
    });
  });

  describe('severity', () => {
    it('filters by the severity of a row', () => {
      const { onFilterBySeverity } = setup([row({})]);

      const badge = screen.getByTestId('alertzeroInvestigationSeverityFilter-conv-1');
      expect(badge).toHaveAccessibleName('Filter by severity: High');
      fireEvent.click(badge);

      expect(onFilterBySeverity).toHaveBeenCalledWith('high');
    });

    it('offers to remove the filter for a severity the queue is filtered to', () => {
      setup([row({})], { selectedSeverities: ['high'] });

      expect(
        screen.getByTestId('alertzeroInvestigationSeverityFilter-conv-1')
      ).toHaveAccessibleName('Remove filter: High');
    });

    it('keeps the filter icon beside the picker for a user who can change the severity', () => {
      setup([row({})], { canManage: true, selectedSeverities: ['high'] });

      expect(screen.getByTestId('alertzeroInvestigationSeverity-conv-1')).toBeInTheDocument();
      expect(
        screen.getByTestId('alertzeroInvestigationSeverityFilter-conv-1')
      ).toHaveAccessibleName('Remove filter: High');
    });
  });
});
