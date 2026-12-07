/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import React from 'react';
import moment from 'moment';
import { i18n } from '@kbn/i18n';
import type { EuiBasicTableColumn, CustomItemAction } from '@elastic/eui';
import { EuiIconTip } from '@elastic/eui';
import { css } from '@emotion/react';
import { type QueryHistoryItem, dateFormat } from '../history_local_storage';
import { swapArrayElements } from './history_starred_queries_helpers';
import { QueryColumn } from './query_column';

const queryFailedLabel = i18n.translate('esqlEditor.query.querieshistory.error', {
  defaultMessage: 'Query failed',
});

const statusIcons = {
  success: {
    type: 'checkCircleFill',
    content: i18n.translate('esqlEditor.query.querieshistory.success', {
      defaultMessage: 'Query ran successfully',
    }),
    testSubj: 'ESQLEditor-queryHistory-success',
  },
  error: {
    type: 'error',
    content: queryFailedLabel,
    testSubj: 'ESQLEditor-queryHistory-error',
  },
  warning: {
    type: 'warning',
    content: queryFailedLabel,
    testSubj: 'ESQLEditor-queryHistory-warning',
  },
} as const;

// Anything but an error or a warning, such as an entry saved without a status, counts as a success.
const getStatusIcon = (status: QueryHistoryItem['status']) =>
  status === 'error'
    ? statusIcons.error
    : status === 'warning'
      ? statusIcons.warning
      : statusIcons.success;

export const getTableColumns = (
  width: number,
  isOnReducedSpaceLayout: boolean,
  actions: Array<CustomItemAction<QueryHistoryItem>>,
  isStarredTab = false
): Array<EuiBasicTableColumn<QueryHistoryItem>> => {
  const columnsArray = [
    {
      field: 'status',
      name: i18n.translate('esqlEditor.query.querieshistory.statusColumnHeader', {
        defaultMessage: 'Status',
      }),
      sortable: false,
      'data-test-subj': 'status',
      render: (status: QueryHistoryItem['status']) => {
        const { type, content, testSubj } = getStatusIcon(status);
        return (
          <EuiIconTip
            position="top"
            content={content}
            type={type}
            color="text"
            size="m"
            iconProps={{ 'data-test-subj': testSubj }}
          />
        );
      },
      width: isOnReducedSpaceLayout ? 'auto' : '55px',
      css: { height: '100%' }, // Vertically align icon
    },
    {
      field: 'queryString',
      'data-test-subj': 'queryString',
      name: i18n.translate('esqlEditor.query.recentQueriesColumnLabel', {
        defaultMessage: 'Query',
      }),
      css: css`
        .euiTableCellContent {
          align-items: flex-start;
        }
      `,
      render: (queryString: QueryHistoryItem['queryString']) => (
        <QueryColumn
          queryString={queryString}
          containerWidth={width}
          isOnReducedSpaceLayout={isOnReducedSpaceLayout}
        />
      ),
    },
    {
      field: 'timeRan',
      'data-test-subj': 'timeRan',
      name: isStarredTab
        ? i18n.translate('esqlEditor.query.dateAddedColumnLabel', {
            defaultMessage: 'Date Added',
          })
        : i18n.translate('esqlEditor.query.timeRanColumnLabel', {
            defaultMessage: 'Time ran',
          }),
      sortable: true,
      render: (timeRan: QueryHistoryItem['timeRan']) => moment(timeRan).format(dateFormat),
      width: isOnReducedSpaceLayout ? 'auto' : '240px',
    },
    {
      name: i18n.translate('esqlEditor.query.querieshistory.actionsColumnHeader', {
        defaultMessage: 'Actions',
      }),
      actions,
      'data-test-subj': 'actions',
      width: isOnReducedSpaceLayout ? 'auto' : '60px',
    },
  ];

  // I need to swap the elements here to get the desired design
  return isOnReducedSpaceLayout ? swapArrayElements(columnsArray, 2, 3) : columnsArray;
};
