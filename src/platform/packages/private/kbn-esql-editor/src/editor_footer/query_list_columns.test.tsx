/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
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
});
