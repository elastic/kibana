/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBasicTable, EuiCode, EuiText, type EuiBasicTableColumn } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { percentOf, type ClickMapElement } from '../../../common/click_map';

/** A count with its share of the total, e.g. `12 • 4.5%`. */
function CountWithShare({ count, total }: { count: number; total: number }) {
  return (
    <span>
      {count}{' '}
      <EuiText component="span" size="xs" color="subdued">
        • {percentOf(count, total)}%
      </EuiText>
    </span>
  );
}

/**
 * The elements clicked, grouped by the chosen property, with the clicks on each, their share of
 * the page's clicks and the users and sessions behind them.
 */
export function ClickMapElementsTable({
  elements,
  totalClicks,
  totalUsers,
  totalSessions,
  groupByLabel,
  isLoading,
}: {
  elements: ClickMapElement[];
  totalClicks: number;
  totalUsers: number;
  totalSessions: number;
  groupByLabel: string;
  isLoading: boolean;
}) {
  const columns: Array<EuiBasicTableColumn<ClickMapElement>> = [
    {
      field: 'key',
      name: groupByLabel,
      truncateText: true,
      width: '40%',
      render: (key: string) => <EuiCode transparentBackground>{key}</EuiCode>,
    },
    {
      field: 'clicks',
      name: i18n.translate('xpack.digitalExperience.clickMap.elements.clicks', {
        defaultMessage: 'Clicks',
      }),
      width: '100px',
      align: 'right',
      render: (clicks: number) => <CountWithShare count={clicks} total={totalClicks} />,
    },
    {
      field: 'users',
      name: i18n.translate('xpack.digitalExperience.clickMap.elements.users', {
        defaultMessage: 'Users clicked',
      }),
      width: '110px',
      align: 'right',
      render: (users: number) => <CountWithShare count={users} total={totalUsers} />,
    },
    {
      field: 'sessions',
      name: i18n.translate('xpack.digitalExperience.clickMap.elements.sessions', {
        defaultMessage: 'Sessions clicked',
      }),
      width: '110px',
      align: 'right',
      render: (sessions: number) => <CountWithShare count={sessions} total={totalSessions} />,
    },
  ];

  return (
    <EuiBasicTable<ClickMapElement>
      tableCaption={i18n.translate('xpack.digitalExperience.clickMap.elements.caption', {
        defaultMessage: 'Most clicked elements',
      })}
      items={elements}
      columns={columns}
      loading={isLoading}
      data-test-subj="digitalExperienceClickMapElements"
    />
  );
}
