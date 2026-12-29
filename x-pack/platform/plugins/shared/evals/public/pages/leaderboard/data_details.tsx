/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiAccordion,
  EuiBadge,
  EuiBasicTable,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIconTip,
  EuiSpacer,
  EuiText,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import type { LeaderboardSlice } from '@kbn/evals-common';
import * as i18n from './translations';

const columns: Array<EuiBasicTableColumn<LeaderboardSlice>> = [
  { field: 'suiteId', name: i18n.COLUMN_SUITE },
  { field: 'datasetName', name: i18n.COLUMN_DATASET },
  { field: 'evaluatorName', name: i18n.COLUMN_EVALUATOR },
  {
    name: i18n.COLUMN_STATUS,
    render: ({ ranked, unrankedReason }: LeaderboardSlice) =>
      ranked || !unrankedReason ? i18n.RANKED_YES : i18n.getUnrankedReason(unrankedReason),
  },
  { field: 'sharedExamples', name: i18n.COLUMN_SHARED_EXAMPLES, align: 'right' },
  {
    field: 'judgeModels',
    name: i18n.COLUMN_JUDGES,
    render: (judgeModels: string[]) => (
      <EuiFlexGroup gutterSize="xs" wrap responsive={false} alignItems="center">
        {judgeModels.map((judge) => (
          <EuiFlexItem grow={false} key={judge}>
            <EuiBadge color="hollow">{judge}</EuiBadge>
          </EuiFlexItem>
        ))}
        {judgeModels.length > 1 && (
          <EuiFlexItem grow={false}>
            <EuiIconTip type="warning" color="warning" content={i18n.MIXED_JUDGES_TOOLTIP} />
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
    ),
  },
];

export const LeaderboardDataDetails: React.FC<{ slices: LeaderboardSlice[] }> = ({ slices }) => {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <EuiAccordion
      id="evalsLeaderboardDataDetails"
      buttonContent={i18n.DATA_DETAILS_TITLE}
      forceState={isOpen ? 'open' : 'closed'}
      onToggle={setIsOpen}
      data-test-subj="evalsLeaderboardDataDetails"
    >
      {/* Rendered only when open: the table's absolutely positioned screen reader text escapes
          the collapsed accordion's clipping and would otherwise stretch the page. */}
      {isOpen && (
        <>
          <EuiSpacer size="s" />
          <EuiText size="s" color="subdued">
            <p>{i18n.DATA_DETAILS_DESCRIPTION}</p>
          </EuiText>
          <EuiSpacer size="s" />
          <EuiBasicTable
            tableCaption={i18n.DATA_DETAILS_TITLE}
            items={slices}
            columns={columns}
            compressed
          />
        </>
      )}
    </EuiAccordion>
  );
};
