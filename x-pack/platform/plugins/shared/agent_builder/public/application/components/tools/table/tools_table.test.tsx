/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import type { ToolDefinition } from '@kbn/agent-builder-common';
import { AgentBuilderToolsTable } from './tools_table';

const mockBulkDeleteTools = jest.fn();
let mockTools: ToolDefinition[] = [];

jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: () => ({ services: { analytics: { reportEvent: jest.fn() } } }),
}));

jest.mock('../../../hooks/use_ui_privileges', () => ({
  useUiPrivileges: () => ({ manageTools: true }),
}));

jest.mock('../../../context/tools_provider', () => ({
  useToolsActions: () => ({ bulkDeleteTools: mockBulkDeleteTools }),
}));

// The table is memoized with no props, so `rerender` won't refresh it. Subscribing to a store
// lets tests push new tools and re-render like the real query hook would.
const mockToolsListeners = new Set<() => void>();
const setMockTools = (tools: ToolDefinition[]) => {
  mockTools = tools;
  mockToolsListeners.forEach((listener) => listener());
};
jest.mock('../../../hooks/tools/use_tools', () => ({
  useToolsService: () => {
    const { useSyncExternalStore } = jest.requireActual('react');
    const tools = useSyncExternalStore(
      (listener: () => void) => {
        mockToolsListeners.add(listener);
        return () => mockToolsListeners.delete(listener);
      },
      () => mockTools
    );
    return { tools, isLoading: false, error: undefined };
  },
}));

// EuiInMemoryTable only renders `childrenBetween` (the selection header) when `search` is set.
const mockSearchConfig = { box: { incremental: true } };
jest.mock('./tools_table_search', () => ({
  useToolsTableSearch: () => ({ searchConfig: mockSearchConfig, results: mockTools }),
}));

jest.mock('./tools_table_columns', () => ({
  useToolsTableColumns: () => [{ field: 'id', name: 'Tool ID', sortable: true }],
}));

const createTool = (id: string): ToolDefinition =>
  ({
    id,
    type: 'esql',
    description: `${id} description`,
    tags: [],
    readonly: false,
    configuration: {},
  }) as unknown as ToolDefinition;

// 25 tools => pages of 10: tool-01..10, tool-11..20, tool-21..25.
const createTools = (count = 25): ToolDefinition[] =>
  Array.from({ length: count }, (_, i) => createTool(`tool-${String(i + 1).padStart(2, '0')}`));

const renderTable = () =>
  render(
    <IntlProvider locale="en">
      <AgentBuilderToolsTable />
    </IntlProvider>
  );

const toggleRow = (id: string) => fireEvent.click(screen.getByTestId(`checkboxSelectRow-${id}`));

const isRowChecked = (id: string) =>
  (screen.getByTestId(`checkboxSelectRow-${id}`) as HTMLInputElement).checked;

const goToPage = (pageNumber: number) =>
  fireEvent.click(screen.getByTestId(`pagination-button-${pageNumber - 1}`));

const getDeletedToolIds = (): string[] => {
  fireEvent.click(screen.getByTestId('agentBuilderToolsBulkDeleteButton'));
  const calls = mockBulkDeleteTools.mock.calls;
  return [...calls[calls.length - 1][0]].sort();
};

describe('AgentBuilderToolsTable', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockTools = createTools();
  });

  describe('selection across pages', () => {
    it('keeps selections from page 1 after moving to page 2 and back', () => {
      renderTable();

      toggleRow('tool-01');
      toggleRow('tool-02');
      goToPage(2);
      goToPage(1);

      expect(isRowChecked('tool-01')).toBe(true);
      expect(isRowChecked('tool-02')).toBe(true);
    });

    it('combines selections made on different pages', () => {
      renderTable();

      toggleRow('tool-01');
      goToPage(2);
      toggleRow('tool-12');

      expect(getDeletedToolIds()).toEqual(['tool-01', 'tool-12']);
    });

    it('deselecting a row on one page keeps selections on other pages', () => {
      renderTable();

      toggleRow('tool-01');
      goToPage(2);
      toggleRow('tool-12');
      toggleRow('tool-13');
      toggleRow('tool-12');

      expect(getDeletedToolIds()).toEqual(['tool-01', 'tool-13']);
    });

    it('header checkbox selects only the current page and keeps other pages', () => {
      renderTable();

      toggleRow('tool-01');
      goToPage(2);
      fireEvent.click(screen.getByTestId('checkboxSelectAll'));

      expect(getDeletedToolIds()).toEqual([
        'tool-01',
        'tool-11',
        'tool-12',
        'tool-13',
        'tool-14',
        'tool-15',
        'tool-16',
        'tool-17',
        'tool-18',
        'tool-19',
        'tool-20',
      ]);
    });

    it('"Select all" selects every tool and survives a page change', () => {
      renderTable();

      toggleRow('tool-01');
      fireEvent.click(screen.getByTestId('agentBuilderToolsSelectAllButton'));
      goToPage(3);

      expect(isRowChecked('tool-25')).toBe(true);
      expect(getDeletedToolIds()).toEqual(mockTools.map((tool) => tool.id).sort());
    });

    it('"Clear selection" clears selections on every page', () => {
      renderTable();

      toggleRow('tool-01');
      goToPage(2);
      toggleRow('tool-12');
      fireEvent.click(screen.getByTestId('agentBuilderToolsClearSelectionButton'));
      goToPage(1);

      expect(isRowChecked('tool-01')).toBe(false);
      expect(screen.queryByTestId('agentBuilderToolsBulkDeleteButton')).not.toBeInTheDocument();
    });

    it('keeps selections when the sort direction changes', () => {
      renderTable();

      toggleRow('tool-01');
      // Sort by id descending: page 1 is now tool-25..tool-16.
      fireEvent.click(screen.getByText('Tool ID'));
      toggleRow('tool-25');

      expect(getDeletedToolIds()).toEqual(['tool-01', 'tool-25']);
    });

    it('drops selected tools that no longer exist', () => {
      renderTable();

      toggleRow('tool-01');
      goToPage(2);
      toggleRow('tool-12');

      act(() => setMockTools(mockTools.filter((tool) => tool.id !== 'tool-01')));

      expect(getDeletedToolIds()).toEqual(['tool-12']);
    });
  });

  describe('read-only tools', () => {
    const READONLY_IDS = ['tool-03', 'tool-14'];

    beforeEach(() => {
      mockTools = createTools().map((tool) =>
        READONLY_IDS.includes(tool.id) ? { ...tool, readonly: true } : tool
      );
    });

    it('renders a disabled checkbox for read-only rows', () => {
      renderTable();

      expect(screen.getByTestId('checkboxSelectRow-tool-03')).toBeDisabled();
      expect(screen.getByTestId('checkboxSelectRow-tool-01')).not.toBeDisabled();
    });

    it('header checkbox skips read-only tools on the current page', () => {
      renderTable();

      fireEvent.click(screen.getByTestId('checkboxSelectAll'));

      expect(getDeletedToolIds()).toEqual([
        'tool-01',
        'tool-02',
        'tool-04',
        'tool-05',
        'tool-06',
        'tool-07',
        'tool-08',
        'tool-09',
        'tool-10',
      ]);
    });

    it('"Select all" skips read-only tools on every page', () => {
      renderTable();

      toggleRow('tool-01');
      fireEvent.click(screen.getByTestId('agentBuilderToolsSelectAllButton'));
      goToPage(2);

      expect(isRowChecked('tool-14')).toBe(false);
      expect(getDeletedToolIds()).toEqual(
        mockTools
          .filter((tool) => !READONLY_IDS.includes(tool.id))
          .map((tool) => tool.id)
          .sort()
      );
    });
  });

  describe('table summary', () => {
    // The summary is split across <strong> tags; match the innermost element holding all of it.
    const getSummaryText = () =>
      screen.getByText(
        (_, element) =>
          !!element?.textContent?.startsWith('Showing') &&
          Array.from(element.children).every((child) => !child.textContent?.startsWith('Showing'))
      ).textContent;

    const changePageSize = (size: number) => {
      fireEvent.click(screen.getByTestId('tablePaginationPopoverButton'));
      fireEvent.click(screen.getByTestId(`tablePagination-${size}-rows`));
    };

    it('shows the range for the current page', () => {
      renderTable();

      goToPage(2);

      expect(getSummaryText()).toBe('Showing 11-20 of 25 Tools');
    });

    it('uses the selected page size for the range', () => {
      renderTable();

      changePageSize(25);

      expect(getSummaryText()).toBe('Showing 1-25 of 25 Tools');
    });
  });
});
