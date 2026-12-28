/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ModalTableColumn, ModalTableProps } from './modal_table';
import { MODAL_TABLE_PAGE_SIZE, ModalTable } from './modal_table';

interface Item {
  name: string;
  rule: string;
}

const createItems = (count: number): Item[] =>
  Array.from({ length: count }, (_, index) => ({
    name: `index-${index + 1}`,
    rule: `rule-${index + 1}`,
  }));

const ITEMS = createItems(30);
const LONG_LIST_LENGTH = MODAL_TABLE_PAGE_SIZE * 2 + 5;

const getRowNames = () =>
  screen
    .getAllByTestId('testTableRow')
    .map((row) => within(row).getAllByRole('cell')[0].textContent);

const getPageNames = (pageIndex: number, count = MODAL_TABLE_PAGE_SIZE) =>
  createItems(LONG_LIST_LENGTH)
    .slice(pageIndex * MODAL_TABLE_PAGE_SIZE, pageIndex * MODAL_TABLE_PAGE_SIZE + count)
    .map(({ name }) => name);

const COLUMNS: ReadonlyArray<ModalTableColumn<Item>> = [
  { id: 'name', name: 'Index', render: ({ name }) => name },
  { id: 'rule', name: 'Rule', render: ({ rule }) => rule },
];

const renderTable = (props: Partial<ModalTableProps<Item>> = {}) =>
  render(
    <ModalTable
      aria-label="Affected indices"
      columns={COLUMNS}
      items={ITEMS}
      getRowId={({ name }) => name}
      data-test-subj="testTable"
      {...props}
    />
  );

describe('ModalTable', () => {
  describe.each([
    ['on its own', false],
    ['nested in a list', true],
  ])('%s', (_, isNested) => {
    it('scrolls the rows under sticky headers, in the same area so their columns line up', () => {
      renderTable({ isNested });

      const table = screen.getByRole('table', { name: 'Affected indices' });
      const [headerRow, ...rows] = within(table).getAllByRole('row');
      expect(
        within(headerRow)
          .getAllByRole('columnheader')
          .map((header) => header.textContent)
      ).toEqual(['Index', 'Rule']);
      expect(rows).toHaveLength(ITEMS.length);
      expect(table).toHaveStyleRule('overflow-y', 'auto');
      expect(headerRow.parentElement).toBe(table);
      expect(headerRow).toHaveStyleRule('position', 'sticky');
      rows.forEach((row) => expect(row.parentElement).toBe(table));
    });

    it('has no pagination while the rows fit in a page', () => {
      renderTable({ isNested, items: createItems(MODAL_TABLE_PAGE_SIZE) });

      expect(screen.getAllByTestId('testTableRow')).toHaveLength(MODAL_TABLE_PAGE_SIZE);
      expect(screen.queryByTestId('testTablePagination')).not.toBeInTheDocument();
    });

    it('mounts a page of rows at a time, with every row reachable through the pagination', async () => {
      renderTable({ isNested, items: createItems(LONG_LIST_LENGTH) });

      const pagination = screen.getByRole('navigation', {
        name: 'Pagination for table: Affected indices',
      });
      expect(getRowNames()).toEqual(getPageNames(0));

      await userEvent.click(within(pagination).getByRole('link', { name: 'Next page' }));
      expect(getRowNames()).toEqual(getPageNames(1));

      await userEvent.click(within(pagination).getByRole('link', { name: 'Last page' }));
      expect(getRowNames()).toEqual(getPageNames(2, 5));

      await userEvent.click(within(pagination).getByRole('link', { name: 'First page' }));
      expect(getRowNames()).toEqual(getPageNames(0));
    });

    it('starts each page from its top, with the table focused', async () => {
      renderTable({ isNested, items: createItems(LONG_LIST_LENGTH) });
      const table = screen.getByRole('table', { name: 'Affected indices' });
      table.scrollTop = 120;

      await userEvent.click(screen.getByRole('link', { name: 'Next page' }));

      expect(table.scrollTop).toBe(0);
      expect(table).toHaveFocus();
    });

    it('stays on the last page when the list shrinks below the open page', async () => {
      const { rerender } = renderTable({ isNested, items: createItems(LONG_LIST_LENGTH) });
      await userEvent.click(screen.getByRole('link', { name: 'Last page' }));

      rerender(
        <ModalTable
          aria-label="Affected indices"
          columns={COLUMNS}
          items={createItems(MODAL_TABLE_PAGE_SIZE + 1)}
          getRowId={({ name }) => name}
          isNested={isNested}
          data-test-subj="testTable"
        />
      );

      expect(getRowNames()).toEqual([`index-${MODAL_TABLE_PAGE_SIZE + 1}`]);
    });

    it('can be focused with the keyboard, showing the focus ring around the sticky headers', async () => {
      renderTable({ isNested });

      await userEvent.tab();

      const table = screen.getByRole('table', { name: 'Affected indices' });
      expect(table).toHaveFocus();
      expect(screen.getByTestId('testTable')).toHaveStyleRule(
        'outline',
        expect.stringContaining('solid'),
        { target: ":has(> [role='table']:focus-visible)" }
      );
    });
  });
});
