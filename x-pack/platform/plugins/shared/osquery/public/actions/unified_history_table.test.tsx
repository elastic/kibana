/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';

import { UnifiedHistoryTable } from './unified_history_table';
import { useUnifiedHistory } from './use_unified_history';
import { useBulkGetUserProfiles } from './use_user_profiles';
import { usePacks } from '../packs/use_packs';
import type { UnifiedHistoryResponse } from '../../common/api/unified_history/types';
import {
  TestProviders,
  createMockLiveRow,
  createMockPackLiveRow,
  createMockRuleRow,
  createMockWorkflowRow,
  createMockScheduledRow,
  defaultPermissions,
  noRunPermissions,
  resetMockCounter,
} from './__test_helpers__/mock_data';
import { allowedExperimentalValues } from '../../common/experimental_features';

const renderWithProviders = (element: React.ReactElement) =>
  render(element, { wrapper: TestProviders });

const mockPush = jest.fn();
const mockReplace = jest.fn();
let mockSearch = '';
const mockUseKibana = jest.fn();

jest.mock('../common/lib/kibana', () => ({
  ...jest.requireActual('../common/lib/kibana'),
  useKibana: () => mockUseKibana(),
  useRouterNavigate: (path: string) => ({ onClick: jest.fn(), href: path }),
}));

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useHistory: () => ({
    push: mockPush,
    replace: mockReplace,
    location: { search: '', pathname: '/history' },
  }),
  useLocation: () => ({ search: mockSearch, pathname: '/history' }),
}));

jest.mock('@elastic/eui', () => ({
  ...jest.requireActual('@elastic/eui'),
  formatDate: (value: unknown) => String(value),
}));

jest.mock('./use_unified_history');
jest.mock('./use_user_profiles');
jest.mock('../packs/use_packs');
jest.mock('../common/use_persisted_page_size', () => ({
  usePersistedPageSize: () => [10, jest.fn()],
  PAGE_SIZE_OPTIONS: [10, 25, 50, 100],
}));

const useUnifiedHistoryMock = useUnifiedHistory as jest.MockedFunction<typeof useUnifiedHistory>;
const useBulkGetUserProfilesMock = useBulkGetUserProfiles as jest.MockedFunction<
  typeof useBulkGetUserProfiles
>;
const usePacksMock = usePacks as jest.MockedFunction<typeof usePacks>;

const mockKibana = (permissions = defaultPermissions) => {
  mockUseKibana.mockReturnValue({
    services: {
      application: { capabilities: { osquery: permissions } },
      http: { post: jest.fn(), get: jest.fn() },
      notifications: { toasts: { addSuccess: jest.fn(), addError: jest.fn() } },
    },
  });
};

const mockPacks = (packs: Array<{ id: string; saved_object_id: string }> = []) => {
  usePacksMock.mockReturnValue({ data: { data: packs } } as never);
};

const mockProfiles = (profilesMap = new Map(), isLoading = false) => {
  useBulkGetUserProfilesMock.mockReturnValue({ profilesMap, isLoading });
};

const mockHistory = ({
  data = [],
  hasMore = false,
  nextPage,
  isLoading = false,
  isFetching = false,
  isPlaceholderData = false,
}: {
  data?: UnifiedHistoryResponse['data'];
  hasMore?: boolean;
  nextPage?: string;
  isLoading?: boolean;
  isFetching?: boolean;
  isPlaceholderData?: boolean;
}) => {
  useUnifiedHistoryMock.mockReturnValue({
    data: { data, hasMore, nextPage },
    isLoading,
    isFetching,
    isPlaceholderData,
    refetch: jest.fn(),
  } as never);
};

describe('UnifiedHistoryTable', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSearch = '';
    resetMockCounter();
    mockKibana();
    mockPacks();
    mockProfiles();
  });

  it('renders table with data', () => {
    const rows = [createMockLiveRow(), createMockLiveRow()];
    mockHistory({ data: rows });

    renderWithProviders(<UnifiedHistoryTable />);

    expect(screen.getByTestId('unifiedHistoryTable')).toBeInTheDocument();
    expect(screen.getAllByRole('row')).toHaveLength(rows.length + 1);
  });

  it('shows loading skeleton when isLoading is true', () => {
    mockHistory({ isLoading: true });

    const { container } = renderWithProviders(<UnifiedHistoryTable />);

    expect(container.querySelector('.euiSkeletonText')).toBeInTheDocument();
    expect(screen.queryByTestId('unifiedHistoryTable')).not.toBeInTheDocument();
  });

  it('renders all history columns', () => {
    mockHistory({ data: [createMockLiveRow()] });

    renderWithProviders(<UnifiedHistoryTable />);

    const columnHeaders = screen.getAllByRole('columnheader');
    const headerTexts = columnHeaders.map((h) => h.textContent);
    expect(headerTexts).toContain('Query or Pack');
    expect(headerTexts).toContain('Source');
    expect(headerTexts).toContain('Results');
    expect(headerTexts).toContain('Agents');
    expect(headerTexts).toContain('Created at');
    expect(headerTexts).toContain('Run by');
    expect(headerTexts).toContain('Actions');
  });

  it('renders HistoryFilters', () => {
    mockHistory({ data: [] });

    renderWithProviders(<UnifiedHistoryTable />);

    expect(screen.getByTestId('history-toolbar-search')).toBeInTheDocument();
  });

  describe('workflow source filter', () => {
    const renderWithWorkflowSteps = (workflowsExtensionsEnabled: boolean) =>
      render(<UnifiedHistoryTable />, {
        wrapper: ({ children }) => (
          <TestProviders
            experimentalFeatures={{ ...allowedExperimentalValues, workflowsExtensionsEnabled }}
          >
            {children}
          </TestProviders>
        ),
      });

    it.each([true, false])(
      'requests workflow rows from the URL whether workflow steps are enabled (%p)',
      (workflowsExtensionsEnabled) => {
        mockSearch = '?sources=workflow,live';
        mockHistory({ data: [] });

        renderWithWorkflowSteps(workflowsExtensionsEnabled);

        expect(useUnifiedHistoryMock).toHaveBeenLastCalledWith(
          expect.objectContaining({ sourceFilters: ['workflow', 'live'] })
        );
      }
    );

    it('still labels existing workflow rows as Workflow when workflow steps are disabled', () => {
      mockHistory({ data: [createMockWorkflowRow()] });

      renderWithWorkflowSteps(false);

      expect(screen.getByText('Workflow')).toBeInTheDocument();
    });
  });

  it('calls useUnifiedHistory with expected parameters', () => {
    mockHistory({ data: [] });

    renderWithProviders(<UnifiedHistoryTable />);

    expect(useUnifiedHistoryMock).toHaveBeenCalledWith(
      expect.objectContaining({
        pageSize: 10,
        startDate: 'now-24h',
        endDate: 'now',
      })
    );
  });

  it('loads user profiles for live rows', () => {
    const rows = [createMockLiveRow()];
    mockHistory({ data: rows });

    renderWithProviders(<UnifiedHistoryTable />);

    expect(useBulkGetUserProfilesMock).toHaveBeenCalledWith(rows);
  });

  it('agents column shows success/error badges when counts present', () => {
    const row = createMockLiveRow({ successCount: 4, errorCount: 1, agentCount: 5 });
    mockHistory({ data: [row] });

    const { container } = renderWithProviders(<UnifiedHistoryTable />);

    const badges = container.querySelectorAll('.euiBadge');
    const badgeTexts = Array.from(badges).map((b) => b.textContent);
    expect(badgeTexts).toContain('4');
    expect(badgeTexts).toContain('1');
  });

  it('agents column falls back to agentCount when no success/error counts', () => {
    const row = createMockLiveRow({
      agentCount: 7,
      successCount: undefined,
      errorCount: undefined,
    });
    mockHistory({ data: [row] });

    renderWithProviders(<UnifiedHistoryTable />);

    expect(screen.getByText('7')).toBeInTheDocument();
  });

  it('results column shows totalRows for single query actions', () => {
    const row = createMockLiveRow({ totalRows: 42 });
    mockHistory({ data: [row] });

    renderWithProviders(<UnifiedHistoryTable />);

    expect(screen.getByText('42')).toBeInTheDocument();
  });

  it('results column shows X of Y for pack actions', () => {
    const row = createMockPackLiveRow({ queriesWithResults: 3, queriesTotal: 5 });
    mockHistory({ data: [row] });

    renderWithProviders(<UnifiedHistoryTable />);

    expect(screen.getByText(/3 of 5/)).toBeInTheDocument();
  });

  it('results column shows em dash when no totalRows', () => {
    const row = createMockLiveRow({ totalRows: undefined, packName: undefined });
    mockHistory({ data: [row] });

    renderWithProviders(<UnifiedHistoryTable />);

    const dashes = screen.getAllByText('\u2014');
    expect(dashes.length).toBeGreaterThanOrEqual(1);
  });

  it('source column renders Live for live row', () => {
    const row = createMockLiveRow();
    mockHistory({ data: [row] });

    renderWithProviders(<UnifiedHistoryTable />);

    expect(screen.getByText('Live')).toBeInTheDocument();
  });

  it('source column shows Rule for rule row', () => {
    const row = createMockRuleRow();
    mockHistory({ data: [row] });

    renderWithProviders(<UnifiedHistoryTable />);

    expect(screen.getByText('Rule')).toBeInTheDocument();
  });

  it('source column shows Workflow for workflow row', () => {
    const row = createMockWorkflowRow();
    mockHistory({ data: [row] });

    renderWithProviders(<UnifiedHistoryTable />);

    expect(screen.getByText('Workflow')).toBeInTheDocument();
  });

  it('run by column shows Elastic for rule row', () => {
    const row = createMockRuleRow();
    mockHistory({ data: [row] });

    renderWithProviders(<UnifiedHistoryTable />);

    expect(screen.getByText('Elastic')).toBeInTheDocument();
  });

  it('details button has correct href for navigation', () => {
    const row = createMockLiveRow({ actionId: 'action-42' });
    mockHistory({ data: [row] });

    renderWithProviders(<UnifiedHistoryTable />);

    const detailsButtons = screen.getAllByLabelText('Details');
    expect(detailsButtons[0].closest('a')).toHaveAttribute('href', '/history/action-42');
  });

  it('play button navigates to /new for single query', () => {
    const row = createMockLiveRow();
    mockHistory({ data: [row] });

    renderWithProviders(<UnifiedHistoryTable />);

    const playButtons = screen.getAllByLabelText('Run query');
    playButtons[0].click();

    expect(mockPush).toHaveBeenCalledWith(
      '/new',
      expect.objectContaining({
        form: expect.objectContaining({
          query: 'SELECT * FROM uptime',
        }),
      })
    );
  });

  it('play button not available without permissions', () => {
    mockKibana(noRunPermissions);
    const row = createMockLiveRow();
    mockHistory({ data: [row] });

    renderWithProviders(<UnifiedHistoryTable />);

    expect(screen.queryAllByLabelText('Run query')).toHaveLength(0);
  });

  describe('single query re-run action', () => {
    const singleQueryPermissions = (overrides: Record<string, boolean>) => ({
      ...noRunPermissions,
      ...overrides,
    });

    it('hides re-run for runSavedQueries without readSavedQueries', () => {
      mockKibana(
        singleQueryPermissions({ runSavedQueries: true, readSavedQueries: false, readPacks: true })
      );
      mockHistory({ data: [createMockLiveRow()] });

      renderWithProviders(<UnifiedHistoryTable />);

      expect(screen.queryAllByLabelText('Run query')).toHaveLength(0);
    });

    it('shows re-run for runSavedQueries with readSavedQueries', () => {
      mockKibana(singleQueryPermissions({ runSavedQueries: true, readSavedQueries: true }));
      mockHistory({ data: [createMockLiveRow()] });

      renderWithProviders(<UnifiedHistoryTable />);

      expect(screen.getAllByLabelText('Run query')).toHaveLength(1);
    });
  });

  describe('pack row re-run action', () => {
    const packRow = () => createMockPackLiveRow({ packId: 'pack-1' });
    const existingPack = [{ id: 'pack-1', saved_object_id: 'pack-1' }];
    const permissionsFor = (overrides: Record<string, boolean>) => ({
      ...noRunPermissions,
      ...overrides,
    });

    it('shows re-run with writeLiveQueries and readPacks without runSavedQueries', () => {
      mockKibana(
        permissionsFor({ writeLiveQueries: true, runSavedQueries: false, readPacks: true })
      );
      mockPacks(existingPack);
      mockHistory({ data: [packRow()] });

      renderWithProviders(<UnifiedHistoryTable />);

      expect(screen.getAllByLabelText('Run query')).toHaveLength(1);
    });

    it('shows re-run with runSavedQueries and readPacks without writeLiveQueries', () => {
      mockKibana(
        permissionsFor({ writeLiveQueries: false, runSavedQueries: true, readPacks: true })
      );
      mockPacks(existingPack);
      mockHistory({ data: [packRow()] });

      renderWithProviders(<UnifiedHistoryTable />);

      expect(screen.getAllByLabelText('Run query')).toHaveLength(1);
    });

    it('hides re-run with readPacks but neither writeLiveQueries nor runSavedQueries', () => {
      mockKibana(
        permissionsFor({ writeLiveQueries: false, runSavedQueries: false, readPacks: true })
      );
      mockPacks(existingPack);
      mockHistory({ data: [packRow()] });

      renderWithProviders(<UnifiedHistoryTable />);

      expect(screen.queryAllByLabelText('Run query')).toHaveLength(0);
    });

    it('hides re-run without readPacks', () => {
      mockKibana(
        permissionsFor({ writeLiveQueries: true, runSavedQueries: true, readPacks: false })
      );
      mockPacks(existingPack);
      mockHistory({ data: [packRow()] });

      renderWithProviders(<UnifiedHistoryTable />);

      expect(screen.queryAllByLabelText('Run query')).toHaveLength(0);
    });

    it('hides re-run when the pack no longer exists', () => {
      mockKibana(
        permissionsFor({ writeLiveQueries: true, runSavedQueries: false, readPacks: true })
      );
      mockPacks([]);
      mockHistory({ data: [packRow()] });

      renderWithProviders(<UnifiedHistoryTable />);

      expect(screen.queryAllByLabelText('Run query')).toHaveLength(0);
    });
  });

  it('search submits on Enter key and updates URL', () => {
    mockHistory({ data: [] });

    renderWithProviders(<UnifiedHistoryTable />);

    const searchInput = screen.getByTestId('history-toolbar-search');
    fireEvent.change(searchInput, { target: { value: 'test-search' } });
    fireEvent.keyDown(searchInput, { key: 'Enter' });

    expect(mockReplace).toHaveBeenCalledWith(
      expect.objectContaining({
        pathname: '/history',
        search: expect.stringContaining('q=test-search'),
      })
    );
  });

  it('query column shows SQL for single query', () => {
    const row = createMockLiveRow({ queryText: 'SELECT * FROM uptime' });
    mockHistory({ data: [row] });

    renderWithProviders(<UnifiedHistoryTable />);

    expect(screen.getByText('SELECT * FROM uptime')).toBeInTheDocument();
  });

  it('query column truncates SQL longer than 90 characters', () => {
    const longQuery =
      'SELECT very_long_column_name, another_column, yet_another FROM some_table WHERE condition = 1 AND more_stuff';
    expect(longQuery.length).toBeGreaterThan(90);
    mockHistory({ data: [createMockLiveRow({ queryText: longQuery })] });

    renderWithProviders(<UnifiedHistoryTable />);

    expect(screen.getByText(`${longQuery.substring(0, 90)}...`)).toBeInTheDocument();
    expect(screen.queryByText(longQuery)).not.toBeInTheDocument();
  });

  it('query column shows SQL of exactly 90 characters untruncated', () => {
    const exactQuery = `SELECT * FROM processes WHERE name = '${'a'.repeat(51)}'`;
    expect(exactQuery).toHaveLength(90);
    mockHistory({ data: [createMockLiveRow({ queryText: exactQuery })] });

    renderWithProviders(<UnifiedHistoryTable />);

    expect(screen.getByText(exactQuery)).toBeInTheDocument();
  });

  it('query column shows pack name for pack query', () => {
    const row = createMockPackLiveRow();
    mockHistory({ data: [row] });

    renderWithProviders(<UnifiedHistoryTable />);

    expect(screen.getByText('My Pack')).toBeInTheDocument();
  });

  it('shows loading indicator on refetch', () => {
    mockHistory({ data: [createMockLiveRow()], isFetching: true });

    const { container } = renderWithProviders(<UnifiedHistoryTable />);

    expect(container.querySelector('.euiBasicTable-loading')).toBeInTheDocument();
  });

  describe('scheduled rows', () => {
    it('renders scheduled row in the table', () => {
      const rows = [createMockScheduledRow()];
      mockHistory({ data: rows });

      renderWithProviders(<UnifiedHistoryTable />);

      expect(screen.getByTestId('unifiedHistoryTable')).toBeInTheDocument();
      expect(screen.getAllByRole('row')).toHaveLength(rows.length + 1);
    });

    it('source column shows Scheduled for scheduled row', () => {
      const row = createMockScheduledRow();
      mockHistory({ data: [row] });

      renderWithProviders(<UnifiedHistoryTable />);

      expect(screen.getByText('Scheduled')).toBeInTheDocument();
    });

    it('query column shows query name with pack badge for scheduled row', () => {
      const row = createMockScheduledRow({
        queryName: 'os_version_query',
        packName: 'Monitoring Pack',
        packId: 'pack-m1',
      });
      mockHistory({ data: [row] });

      renderWithProviders(<UnifiedHistoryTable />);

      expect(screen.getByText('os_version_query')).toBeInTheDocument();
      expect(screen.getByText('Monitoring Pack')).toBeInTheDocument();
    });

    it('query column falls back to scheduleId and packId when names are absent (cross-project row)', () => {
      const row = createMockScheduledRow({
        queryName: undefined,
        packName: undefined,
        scheduleId: 'sched-xp-1',
        packId: 'pack-xp-1',
      });
      mockHistory({ data: [row] });

      renderWithProviders(<UnifiedHistoryTable />);

      expect(screen.getByText('sched-xp-1')).toBeInTheDocument();
      expect(screen.getByText('pack-xp-1')).toBeInTheDocument();
    });

    it('query column falls back to ids when names are empty strings (cross-project row)', () => {
      const row = createMockScheduledRow({
        queryName: '',
        packName: '',
        scheduleId: 'sched-xp-2',
        packId: 'pack-xp-2',
      });
      mockHistory({ data: [row] });

      renderWithProviders(<UnifiedHistoryTable />);

      expect(screen.getByText('sched-xp-2')).toBeInTheDocument();
      expect(screen.getByText('pack-xp-2')).toBeInTheDocument();
    });

    it('results column shows totalRows for scheduled row', () => {
      const row = createMockScheduledRow({ totalRows: 20 });
      mockHistory({ data: [row] });

      renderWithProviders(<UnifiedHistoryTable />);

      expect(screen.getByText('20')).toBeInTheDocument();
    });

    it('run by column shows Elastic for scheduled row', () => {
      const row = createMockScheduledRow();
      mockHistory({ data: [row] });

      renderWithProviders(<UnifiedHistoryTable />);

      expect(screen.getByText('Elastic')).toBeInTheDocument();
    });

    it('play button is not available for scheduled rows', () => {
      const row = createMockScheduledRow();
      mockHistory({ data: [row] });

      renderWithProviders(<UnifiedHistoryTable />);

      expect(screen.queryAllByLabelText('Run query')).toHaveLength(0);
    });

    it('details button navigates to scheduled execution route', () => {
      const row = createMockScheduledRow({
        scheduleId: 'sched-1',
        executionCount: 3,
      });
      mockHistory({ data: [row] });

      renderWithProviders(<UnifiedHistoryTable />);

      const detailsButtons = screen.getAllByLabelText('Details');
      expect(detailsButtons[0].closest('a')).toHaveAttribute(
        'href',
        '/history/scheduled/sched-1/3'
      );
    });

    it('live row query column is unaffected by the scheduled-row fallback logic', () => {
      const row = createMockLiveRow({ queryText: 'SELECT * FROM uptime' });
      mockHistory({ data: [row] });

      renderWithProviders(<UnifiedHistoryTable />);

      expect(screen.getByText('SELECT * FROM uptime')).toBeInTheDocument();
    });

    it('renders mixed live and scheduled rows together', () => {
      const rows = [createMockLiveRow(), createMockScheduledRow(), createMockRuleRow()];
      mockHistory({ data: rows });

      renderWithProviders(<UnifiedHistoryTable />);

      expect(screen.getAllByRole('row')).toHaveLength(rows.length + 1);
      expect(screen.getByText('Live')).toBeInTheDocument();
      expect(screen.getByText('Scheduled')).toBeInTheDocument();
      expect(screen.getByText('Rule')).toBeInTheDocument();
    });
  });

  describe('column visibility', () => {
    beforeEach(() => {
      localStorage.clear();
    });

    it('renders column picker in toolbar', () => {
      mockHistory({ data: [createMockLiveRow()] });

      renderWithProviders(<UnifiedHistoryTable />);

      expect(screen.getByText('Columns: 7')).toBeInTheDocument();
    });

    it('all columns visible by default', () => {
      mockHistory({ data: [createMockLiveRow()] });

      renderWithProviders(<UnifiedHistoryTable />);

      const headers = screen.getAllByRole('columnheader').map((h) => h.textContent);
      expect(headers).toContain('Query or Pack');
      expect(headers).toContain('Tags');
      expect(headers).toContain('Results');
      expect(headers).toContain('Source');
      expect(headers).toContain('Agents');
      expect(headers).toContain('Created at');
      expect(headers).toContain('Run by');
      expect(headers).toContain('Actions');
    });

    it('actions column is always visible even when columns are restricted via localStorage', () => {
      localStorage.setItem('osquery:historyColumns', JSON.stringify(['query', 'created_at']));
      mockHistory({ data: [createMockLiveRow()] });

      renderWithProviders(<UnifiedHistoryTable />);

      const headers = screen.getAllByRole('columnheader').map((h) => h.textContent);
      expect(headers).toContain('Actions');
      expect(headers).toContain('Query or Pack');
      expect(headers).toContain('Created at');
      expect(headers).not.toContain('Tags');
      expect(headers).not.toContain('Source');
    });
  });

  describe('Created at column', () => {
    it('shows plannedTime for a scheduled row (not the streaming timestamp)', () => {
      const row = createMockScheduledRow({
        plannedTime: '2025-06-15T08:00:00.000Z',
        timestamp: '2025-06-15T08:05:37.123Z',
      });
      mockHistory({ data: [row] });

      renderWithProviders(<UnifiedHistoryTable />);

      expect(screen.getByText('2025-06-15T08:00:00.000Z')).toBeInTheDocument();
      expect(screen.queryByText('2025-06-15T08:05:37.123Z')).not.toBeInTheDocument();
    });

    it('shows timestamp for a live row (no plannedTime)', () => {
      const row = createMockLiveRow({ timestamp: '2025-06-15T09:30:00.000Z' });
      mockHistory({ data: [row] });

      renderWithProviders(<UnifiedHistoryTable />);

      expect(screen.getByText('2025-06-15T09:30:00.000Z')).toBeInTheDocument();
    });

    it('displayed Created at values follow ascending row order for a mixed page', () => {
      const rows = [
        createMockScheduledRow({
          plannedTime: '2025-06-15T07:00:00.000Z',
          timestamp: '2025-06-15T07:05:00.000Z',
        }),
        createMockScheduledRow({
          plannedTime: '2025-06-15T08:00:00.000Z',
          timestamp: '2025-06-15T08:07:00.000Z',
        }),
        createMockLiveRow({ timestamp: '2025-06-15T09:00:00.000Z' }),
      ];
      mockHistory({ data: rows });

      renderWithProviders(<UnifiedHistoryTable />);

      const createdAtHeader = screen
        .getAllByRole('columnheader')
        .find((h) => h.textContent === 'Created at');
      expect(createdAtHeader).toBeTruthy();
      const colIndex =
        Array.from(createdAtHeader!.closest('tr')!.children).indexOf(createdAtHeader!) + 1;
      const dataRows = screen.getAllByRole('row').slice(1);
      const cellValues = dataRows.map(
        (r) => (r.querySelectorAll('td')[colIndex - 1] as HTMLElement)?.textContent ?? ''
      );

      expect(cellValues).toEqual([
        '2025-06-15T07:00:00.000Z',
        '2025-06-15T08:00:00.000Z',
        '2025-06-15T09:00:00.000Z',
      ]);
    });
  });

  describe('sort direction', () => {
    it('renders sort fields popover in toolbar', () => {
      mockHistory({ data: [] });

      renderWithProviders(<UnifiedHistoryTable />);

      expect(screen.getByText('Sort fields')).toBeInTheDocument();
    });

    it('passes default desc sortDirection to useUnifiedHistory', () => {
      mockHistory({ data: [] });

      renderWithProviders(<UnifiedHistoryTable />);

      expect(useUnifiedHistoryMock).toHaveBeenCalledWith(
        expect.objectContaining({ sortDirection: 'desc' })
      );
    });
  });

  describe('pagination', () => {
    it('does not advertise extra pages while showing placeholder (stale) data', () => {
      const rows = Array.from({ length: 20 }, () => createMockLiveRow());
      mockHistory({
        data: rows,
        hasMore: true,
        nextPage: 'cursor-abc',
        isPlaceholderData: true,
      });

      const { container } = renderWithProviders(<UnifiedHistoryTable />);

      // When data is stale (placeholder), the forward arrow should be disabled
      // even though the stale response has hasMore: true.
      const nextButton = container.querySelector('[data-test-subj="pagination-button-next"]');
      expect(nextButton).toBeTruthy();
      expect(nextButton).toBeDisabled();
    });
  });
});
