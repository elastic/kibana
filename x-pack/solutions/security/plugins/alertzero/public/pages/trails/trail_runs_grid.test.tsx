/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EuiDataGrid, EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import type { TrailListItem, TrailRunGroup } from '@kbn/alertzero-common';
import { useTrailLinks } from './graph/use_trail_links';
import { TrailRunsGrid } from './trail_runs_grid';

jest.mock('./graph/use_trail_links');
jest.mock('@elastic/eui', () => {
  const actual = jest.requireActual('@elastic/eui');
  const { createElement } = jest.requireActual('react');
  // Renders the real grid and records the props it was given.
  const mockEuiDataGrid = jest.fn((props) => createElement(actual.EuiDataGrid, props));
  return { ...actual, EuiDataGrid: mockEuiDataGrid };
});

const mockUseTrailLinks = useTrailLinks as jest.Mock;
const getRuleHref = jest.fn();
const getRunHref = jest.fn();

const item = (overrides: Partial<TrailListItem> = {}): TrailListItem => ({
  batchExecutionId: 'exec-1',
  workflowId: 'system-security-floor-alert-triage-batch',
  ruleId: 'rule-1',
  startedAt: '2026-11-20T10:00:00.000Z',
  status: 'completed',
  ruleName: 'Suspicious Login',
  alertCount: 12,
  verdictCounts: { true_positive: 2, false_positive: 9, inconclusive: 1 },
  ...overrides,
});

const renderGrid = (props: Partial<React.ComponentProps<typeof TrailRunsGrid>> = {}) => {
  const onOpenTrail = jest.fn();
  const onPageChange = jest.fn();
  const onPerPageChange = jest.fn();
  const items = props.items ?? [item()];
  const utils = render(
    <KibanaContextProvider services={{ uiSettings: { get: () => 'UTC' } }}>
      <I18nProvider>
        <EuiProvider>
          <TrailRunsGrid
            group="true_positive"
            items={items}
            total={items.length}
            page={1}
            perPage={20}
            isLoading={false}
            getTrailHref={(id) => `/app/alertzero/trails?trail=${id}`}
            onOpenTrail={onOpenTrail}
            onPageChange={onPageChange}
            onPerPageChange={onPerPageChange}
            {...props}
          />
        </EuiProvider>
      </I18nProvider>
    </KibanaContextProvider>
  );
  return { ...utils, onOpenTrail, onPageChange, onPerPageChange };
};

/** The grid cell of a column in the row of a run: the grid renders one gridcell per column. */
const getCell = (batchExecutionId: string, columnId: string): HTMLElement => {
  const row = screen
    .getAllByRole('gridcell')
    .filter((cell) => cell.getAttribute('data-gridcell-column-id') === 'startedAt')
    .find((cell) => within(cell).queryByTestId(`trailRunOpen-${batchExecutionId}`));
  const rowIndex = row?.getAttribute('data-gridcell-row-index');
  const cell = screen
    .getAllByRole('gridcell')
    .find(
      (candidate) =>
        candidate.getAttribute('data-gridcell-row-index') === rowIndex &&
        candidate.getAttribute('data-gridcell-column-id') === columnId
    );
  if (!cell) throw new Error(`No ${columnId} cell for ${batchExecutionId}`);
  return cell;
};

beforeEach(() => {
  jest.clearAllMocks();
  getRuleHref.mockImplementation((ruleId?: string) => (ruleId ? `/app/rule/${ruleId}` : undefined));
  getRunHref.mockImplementation(
    (workflowId: string, executionId: string) => `/app/workflow/${workflowId}/${executionId}`
  );
  mockUseTrailLinks.mockReturnValue({ getRuleHref, getRunHref });
});

describe('trail_runs_grid', () => {
  it('names the grid and its columns', () => {
    renderGrid({ group: 'false_positive' });

    expect(
      screen.getByRole('grid', { name: /Triage runs with false positive alerts/ })
    ).toBeInTheDocument();
    expect(screen.getAllByRole('columnheader').map((header) => header.textContent)).toEqual([
      'Actions',
      'Triage run',
      'Detection rule',
      'Alerts',
      'Verdicts',
      'Status',
    ]);
  });

  it.each<[TrailRunGroup, RegExp]>([
    ['true_positive', /Triage runs with true positive alerts/],
    ['false_positive', /Triage runs with false positive alerts/],
    ['other', /Other triage runs/],
  ])('gives the %s grid its own accessible name', (group, name) => {
    renderGrid({ group });

    expect(screen.getByRole('grid', { name })).toBeInTheDocument();
    expect(screen.getByTestId(`trailRunsGrid-${group}`)).toBeInTheDocument();
  });

  it('renders a row per item with rule, verdict badges and status', () => {
    renderGrid({
      items: [
        item(),
        item({ batchExecutionId: 'exec-2', ruleName: 'Port Scan', status: 'timed_out' }),
      ],
    });

    expect(screen.getByTestId('trailRunRule-exec-1')).toHaveTextContent('Suspicious Login');
    expect(within(getCell('exec-1', 'verdicts')).getByText('2 true positive')).toBeInTheDocument();
    expect(within(getCell('exec-1', 'verdicts')).getByText('9 false positive')).toBeInTheDocument();
    expect(within(getCell('exec-1', 'verdicts')).getByText('1 inconclusive')).toBeInTheDocument();
    expect(within(getCell('exec-1', 'status')).getByText('Completed')).toBeInTheDocument();
    expect(screen.getByTestId('trailRunRule-exec-2')).toHaveTextContent('Port Scan');
    expect(within(getCell('exec-2', 'status')).getByText('Failed')).toBeInTheDocument();
  });

  describe('the alerts column', () => {
    const counts = { true_positive: 2, false_positive: 9, inconclusive: 1, no_verdict: 3 };

    it.each<[TrailRunGroup, string]>([
      ['true_positive', '2'],
      ['false_positive', '9'],
      ['other', '4'],
    ])('shows the alerts of the %s group', (group, expected) => {
      renderGrid({ group, items: [item({ verdictCounts: counts })] });

      expect(screen.getByTestId('trailRunAlertCount-exec-1')).toHaveTextContent(
        new RegExp(`^${expected}$`)
      );
    });

    it('shows 0 for a run whose counts are all zero', () => {
      renderGrid({
        group: 'other',
        items: [
          item({
            verdictCounts: { true_positive: 0, false_positive: 0, inconclusive: 0, no_verdict: 0 },
          }),
        ],
      });

      expect(screen.getByTestId('trailRunAlertCount-exec-1')).toHaveTextContent(/^0$/);
    });

    it.each<TrailRunGroup>(['true_positive', 'false_positive', 'other'])(
      'shows an em dash in the %s group for a run without readable counts',
      (group) => {
        renderGrid({ group, items: [item({ verdictCounts: undefined })] });

        expect(screen.getByTestId('trailRunAlertCount-exec-1')).toHaveTextContent('—');
      }
    );
  });

  it('renders an em dash for a run without a rule name or verdict counts', () => {
    renderGrid({ items: [item({ ruleName: undefined, verdictCounts: undefined })] });

    expect(screen.getByTestId('trailRunRule-exec-1')).toHaveTextContent('—');
    expect(screen.getByTestId('trailRunVerdicts-exec-1')).toHaveTextContent('—');
  });

  it('shows verdict badges only for counts above zero', () => {
    renderGrid({
      items: [item({ verdictCounts: { true_positive: 4, false_positive: 0, no_verdict: 1 } })],
    });

    const verdicts = screen.getByTestId('trailRunVerdicts-exec-1');
    expect(within(verdicts).getByText('4 true positive')).toBeInTheDocument();
    expect(within(verdicts).getByText('1 no verdict')).toBeInTheDocument();
    expect(within(verdicts).queryByText(/false positive/)).not.toBeInTheDocument();
    expect(within(verdicts).queryByText(/inconclusive/)).not.toBeInTheDocument();
  });

  it('renders an em dash when all verdict counts are zero', () => {
    renderGrid({
      items: [
        item({
          verdictCounts: { true_positive: 0, false_positive: 0, inconclusive: 0, no_verdict: 0 },
        }),
      ],
    });

    const verdicts = screen.getByTestId('trailRunVerdicts-exec-1');
    expect(verdicts).toHaveTextContent('—');
    expect(
      within(verdicts).queryByText(/true positive|false positive|inconclusive|no verdict/)
    ).toBe(null);
  });

  it('maps the execution status to a label and shows an unknown status verbatim', () => {
    renderGrid({
      items: [
        item({ batchExecutionId: 'a', status: 'running' }),
        item({ batchExecutionId: 'b', status: 'timed_out' }),
        item({ batchExecutionId: 'c', status: 'skipped_for_now' }),
      ],
    });

    expect(within(getCell('a', 'status')).getByText('In progress')).toBeVisible();
    expect(within(getCell('b', 'status')).getByText('Failed')).toBeVisible();
    expect(within(getCell('c', 'status')).getByText('skipped_for_now')).toBeVisible();
  });

  describe('the run date link', () => {
    it('shows the start time to the second as the link, named with the rule', () => {
      renderGrid();

      const link = screen.getByTestId('trailRunOpen-exec-1');
      expect(within(link).getByTestId('trailRunTime-exec-1')).toHaveTextContent(
        /Nov 20, 2026.*10:00:00/
      );
      expect(link).toHaveAttribute(
        'aria-label',
        expect.stringMatching(/Nov 20, 2026.*Suspicious Login/)
      );
      expect(link).not.toHaveTextContent('Suspicious Login');
      expect(link).toHaveAttribute('href', '/app/alertzero/trails?trail=exec-1');
    });

    it('names the run without a rule by its start time alone', () => {
      renderGrid({ items: [item({ ruleName: undefined })] });

      expect(screen.getByTestId('trailRunOpen-exec-1')).toHaveAttribute(
        'aria-label',
        expect.stringMatching(/^Open trail of the triage run started Nov 20, 2026.*$/)
      );
    });

    it('shows the start time only once per row', () => {
      renderGrid();

      expect(within(getCell('exec-1', 'startedAt')).getAllByText(/Nov 20, 2026/)).toHaveLength(1);
    });

    it('tells two runs of the same rule started in the same minute apart by the seconds', () => {
      renderGrid({
        items: [
          item({ batchExecutionId: 'run-a-0000', startedAt: '2026-11-20T16:39:40.000Z' }),
          item({ batchExecutionId: 'run-b-0000', startedAt: '2026-11-20T16:39:55.000Z' }),
        ],
      });

      expect(screen.getByTestId('trailRunTime-run-a-0000').textContent).toMatch(/4:39:40/);
      expect(screen.getByTestId('trailRunTime-run-b-0000').textContent).toMatch(/4:39:55/);
      expect(screen.getByTestId('trailRunOpen-run-a-0000')).toHaveAttribute(
        'aria-label',
        expect.stringMatching(/4:39:40/)
      );
    });

    it('opens the trail once on a plain click', () => {
      const { onOpenTrail } = renderGrid();

      fireEvent.click(screen.getByTestId('trailRunOpen-exec-1'));

      expect(onOpenTrail).toHaveBeenCalledTimes(1);
      expect(onOpenTrail).toHaveBeenCalledWith('exec-1');
    });

    it('leaves modified clicks to the browser: nothing opens and the href is not prevented', () => {
      // A hash href: jsdom cannot follow any other, and reports an error for each such click.
      const { onOpenTrail } = renderGrid({ getTrailHref: (id) => `#trail=${id}` });
      const link = screen.getByTestId('trailRunOpen-exec-1');

      const clicks = [
        { metaKey: true },
        { ctrlKey: true },
        { shiftKey: true },
        { altKey: true },
      ].map((modifier) => {
        const click = createEvent.click(link, modifier);
        fireEvent(link, click);
        return click;
      });

      expect(onOpenTrail).not.toHaveBeenCalled();
      expect(clicks.map(({ defaultPrevented }) => defaultPrevented)).toEqual([
        false,
        false,
        false,
        false,
      ]);
    });

    it('prevents the href of a plain click, which opens the flyout instead', () => {
      renderGrid();
      const click = createEvent.click(screen.getByTestId('trailRunOpen-exec-1'));

      fireEvent(screen.getByTestId('trailRunOpen-exec-1'), click);

      expect(click.defaultPrevented).toBe(true);
    });

    it('opens the trail with the keyboard', async () => {
      const { onOpenTrail } = renderGrid();

      screen.getByTestId('trailRunOpen-exec-1').focus();
      await userEvent.keyboard('{Enter}');

      expect(onOpenTrail).toHaveBeenCalledTimes(1);
      expect(onOpenTrail).toHaveBeenCalledWith('exec-1');
    });
  });

  describe('the actions column', () => {
    it('has the three icons, each with an accessible name', () => {
      renderGrid();

      const cell = getCell('exec-1', 'actions');
      expect(within(cell).getByRole('button', { name: 'Open trail' })).toBeInTheDocument();
      expect(within(cell).getByRole('link', { name: 'Open detection rule' })).toHaveAttribute(
        'href',
        '/app/rule/rule-1'
      );
      expect(within(cell).getByRole('link', { name: 'Open workflow execution' })).toHaveAttribute(
        'href',
        '/app/workflow/system-security-floor-alert-triage-batch/exec-1'
      );
    });

    it('builds the links from the run, with the rule id, workflow id and execution id', () => {
      renderGrid({ items: [item({ ruleId: 'rule-9', workflowId: 'wf-9' })] });

      expect(getRuleHref).toHaveBeenCalledWith('rule-9');
      expect(getRunHref).toHaveBeenCalledWith('wf-9', 'exec-1');
    });

    it('opens the rule and the run in a new tab', () => {
      renderGrid();

      expect(screen.getByTestId('trailRunOpenRule-exec-1')).toHaveAttribute('target', '_blank');
      expect(screen.getByTestId('trailRunOpenRun-exec-1')).toHaveAttribute('target', '_blank');
      expect(screen.getByTestId('trailRunOpenRule-exec-1')).toHaveAttribute(
        'rel',
        expect.stringContaining('noopener')
      );
    });

    it('opens the trail from its icon, with the mouse and with Enter and Space', async () => {
      const { onOpenTrail } = renderGrid();
      const icon = screen.getByTestId('trailRunOpenTrail-exec-1');

      fireEvent.click(icon);
      await act(async () => {
        icon.focus();
        await userEvent.keyboard('{Enter}');
        await userEvent.keyboard(' ');
      });

      expect(onOpenTrail).toHaveBeenCalledTimes(3);
      expect(onOpenTrail).toHaveBeenLastCalledWith('exec-1');
      // The focused icon names itself in a tooltip.
      expect(await screen.findByRole('tooltip')).toHaveTextContent('Open trail');
    });

    it('leaves out the rule icon when the rule cannot be opened', () => {
      renderGrid({ items: [item({ ruleId: undefined })] });

      expect(screen.queryByTestId('trailRunOpenRule-exec-1')).not.toBeInTheDocument();
      expect(screen.getByTestId('trailRunOpenRun-exec-1')).toBeInTheDocument();
      expect(screen.getByTestId('trailRunOpenTrail-exec-1')).toBeInTheDocument();
    });

    it('leaves out the run icon when the execution cannot be opened', () => {
      getRunHref.mockReturnValue(undefined);
      renderGrid();

      expect(screen.queryByTestId('trailRunOpenRun-exec-1')).not.toBeInTheDocument();
      expect(screen.getByTestId('trailRunOpenRule-exec-1')).toBeInTheDocument();
      expect(screen.getByTestId('trailRunOpenTrail-exec-1')).toBeInTheDocument();
    });

    it('decides each row on its own', () => {
      getRuleHref.mockImplementation((ruleId?: string) =>
        ruleId === 'rule-b' ? undefined : `/app/rule/${ruleId}`
      );
      renderGrid({
        items: [
          item({ batchExecutionId: 'a', ruleId: 'rule-a' }),
          item({ batchExecutionId: 'b', ruleId: 'rule-b' }),
        ],
      });

      expect(screen.getByTestId('trailRunOpenRule-a')).toBeInTheDocument();
      expect(screen.queryByTestId('trailRunOpenRule-b')).not.toBeInTheDocument();
    });

    it('shows a tooltip with the name of the icon', async () => {
      renderGrid();

      fireEvent.mouseOver(screen.getByTestId('trailRunOpenRule-exec-1'));

      expect(await screen.findByRole('tooltip')).toHaveTextContent('Open detection rule');
    });
  });

  describe('pagination', () => {
    const manyItems = Array.from({ length: 3 }, (_, index) =>
      item({ batchExecutionId: `exec-${index}` })
    );

    it('shows the page of the props out of the pages the total makes', () => {
      renderGrid({ items: manyItems, total: 45, page: 2, perPage: 20 });

      expect(screen.getByRole('grid')).toHaveAttribute(
        'aria-label',
        expect.stringContaining('Page 2 of 3')
      );
      expect(screen.getByTestId('pagination-button-1')).toHaveAttribute('aria-current', 'page');
    });

    it('renders the rows it was given on a later page', () => {
      renderGrid({ items: manyItems, total: 45, page: 2, perPage: 20 });

      expect(screen.getAllByTestId(/^trailRunOpen-exec-/)).toHaveLength(3);
      expect(screen.getByTestId('trailRunRule-exec-0')).toHaveTextContent('Suspicious Login');
    });

    it('renders the rows of the last, shorter page', () => {
      renderGrid({ items: manyItems, total: 43, page: 3, perPage: 20 });

      expect(screen.getAllByTestId(/^trailRunOpen-exec-/)).toHaveLength(3);
    });

    it('asks for the page the user picks, one-based', () => {
      const { onPageChange } = renderGrid({ items: manyItems, total: 45, page: 1, perPage: 20 });

      fireEvent.click(screen.getByTestId('pagination-button-1'));

      expect(onPageChange).toHaveBeenCalledWith(2);
    });

    it('offers 10, 20 and 50 runs per page and reports the choice', async () => {
      const { onPerPageChange } = renderGrid({ items: manyItems, total: 45 });

      fireEvent.click(screen.getByTestId('tablePaginationPopoverButton'));
      const options = await screen.findAllByTestId(/^tablePagination-\d+-rows$/);

      expect(options.map((option) => option.textContent)).toEqual([
        '10 rows',
        '20 rows',
        '50 rows',
      ]);
      fireEvent.click(screen.getByTestId('tablePagination-50-rows'));
      expect(onPerPageChange).toHaveBeenCalledWith(50);
    });
  });

  describe('loading', () => {
    it('shows a progress bar over the rows while the next ones load', () => {
      renderGrid({ isLoading: true });

      expect(screen.getByTestId('trailRunsGridLoading-true_positive')).toBeInTheDocument();
      expect(screen.getByTestId('trailRunOpen-exec-1')).toBeVisible();
    });

    it('shows no progress bar once the rows have arrived', () => {
      renderGrid({ isLoading: false });

      expect(screen.queryByTestId('trailRunsGridLoading-true_positive')).not.toBeInTheDocument();
    });
  });
});

describe('TrailRunsGrid row heights', () => {
  it('keeps rows at a fixed height: auto heights loop under a scrollbar and freeze the page', () => {
    renderGrid();

    const calls = (EuiDataGrid as unknown as jest.Mock).mock.calls;
    expect(calls.length).toBeGreaterThan(0);
    calls.forEach(([props]) => {
      expect(props.rowHeightsOptions?.defaultHeight).not.toBe('auto');
    });
  });
});
