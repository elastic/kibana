/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import React from 'react';
import { render, screen } from '@testing-library/react';
import type { EuiTableFieldDataColumnType } from '@elastic/eui';
import type { QueryHistoryItem } from '../history_local_storage';
import { getTableColumns } from './query_list_columns';

describe('getTableColumns', () => {
  it('should get the table columns correctly', async () => {
    const columns = getTableColumns(50, false, []);
    expect(columns).toEqual([
      {
        css: {
          height: '100%',
        },
        'data-test-subj': 'status',
        field: 'status',
        name: 'Status',
        render: expect.anything(),
        sortable: false,
        width: '55px',
      },
      {
        'data-test-subj': 'queryString',
        field: 'queryString',
        name: 'Query',
        render: expect.anything(),
        css: expect.anything(),
      },
      {
        'data-test-subj': 'timeRan',
        field: 'timeRan',
        name: 'Time ran',
        render: expect.anything(),
        sortable: true,
        width: '240px',
      },
      {
        actions: [],
        'data-test-subj': 'actions',
        name: 'Actions',
        width: '60px',
      },
    ]);
  });

  it('should get the table columns correctly for the starred list', async () => {
    const columns = getTableColumns(50, false, [], true);
    expect(columns).toEqual([
      {
        css: {
          height: '100%',
        },
        'data-test-subj': 'status',
        field: 'status',
        name: 'Status',
        render: expect.anything(),
        sortable: false,
        width: '55px',
      },
      {
        'data-test-subj': 'queryString',
        field: 'queryString',
        name: 'Query',
        render: expect.anything(),
        css: expect.anything(),
      },
      {
        'data-test-subj': 'timeRan',
        field: 'timeRan',
        name: 'Date Added',
        render: expect.anything(),
        sortable: true,
        width: '240px',
      },
      {
        actions: [],
        'data-test-subj': 'actions',
        name: 'Actions',
        width: '60px',
      },
    ]);
  });

  it('should get the history table columns correctly for reduced space', async () => {
    const columns = getTableColumns(50, true, []);
    expect(columns).toEqual([
      {
        css: {
          height: '100%',
        },
        'data-test-subj': 'status',
        field: 'status',
        name: 'Status',
        render: expect.anything(),
        sortable: false,
        width: 'auto',
      },
      {
        'data-test-subj': 'queryString',
        field: 'queryString',
        name: 'Query',
        render: expect.anything(),
        css: expect.anything(),
      },
      {
        actions: [],
        'data-test-subj': 'actions',
        name: 'Actions',
        width: 'auto',
      },
      {
        'data-test-subj': 'timeRan',
        field: 'timeRan',
        name: 'Time ran',
        render: expect.anything(),
        sortable: true,
        width: 'auto',
      },
    ]);
  });

  describe('the status icon', () => {
    const statusSubjects = [
      'ESQLEditor-queryHistory-success',
      'ESQLEditor-queryHistory-error',
      'ESQLEditor-queryHistory-warning',
    ];

    const renderStatus = (status: QueryHistoryItem['status']) => {
      const [statusColumn] = getTableColumns(900, false, []);
      const item: QueryHistoryItem = { queryString: 'FROM logs', timeRan: '', status };
      const { render: renderCell } = statusColumn as EuiTableFieldDataColumnType<QueryHistoryItem>;
      render(<>{renderCell?.(status, item)}</>);
    };

    const cases: Array<[QueryHistoryItem['status'], string]> = [
      ['success', 'ESQLEditor-queryHistory-success'],
      ['error', 'ESQLEditor-queryHistory-error'],
      ['warning', 'ESQLEditor-queryHistory-warning'],
      // Entries saved without a status, or with one we do not know, count as successful
      [undefined, 'ESQLEditor-queryHistory-success'],
      ['constructor' as QueryHistoryItem['status'], 'ESQLEditor-queryHistory-success'],
    ];

    it.each(cases)('shows one icon for the status %s', (status, expectedSubject) => {
      renderStatus(status);

      expect(screen.getByTestId(expectedSubject)).toBeInTheDocument();
      for (const subject of statusSubjects.filter((candidate) => candidate !== expectedSubject)) {
        expect(screen.queryByTestId(subject)).not.toBeInTheDocument();
      }
    });
  });
});
