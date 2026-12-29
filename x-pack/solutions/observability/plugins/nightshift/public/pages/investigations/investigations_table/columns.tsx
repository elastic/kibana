/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiFlexGroup,
  EuiLink,
  EuiScreenReaderOnly,
  EuiText,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import type { InvestigationSummary } from '@kbn/agentic-investigations-plugin/common';
import { getEbtProps } from '@kbn/ebt-click';
import { FormattedRelative } from '@kbn/i18n-react';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';
import { TABLE_TRANSLATIONS as t } from './translations';

const DateCell = ({ value }: { value: string }) => (
  <EuiText size="xs" color="subdued" css={{ whiteSpace: 'nowrap' }}>
    <FormattedRelative value={value} />
  </EuiText>
);

export const getInvestigationsTableColumns = ({
  onInvestigationClick,
  renderRowActions,
}: {
  onInvestigationClick: (investigation: InvestigationSummary) => void;
  renderRowActions?: (investigation: InvestigationSummary) => React.ReactNode;
}): Array<EuiBasicTableColumn<InvestigationSummary>> => [
  {
    field: 'title',
    name: t.columnInvestigation,
    sortable: true,
    render: (_title: string, investigation) => {
      const title = investigation.title || t.untitled;
      return (
        <EuiFlexGroup direction="column" gutterSize="xs" responsive={false} css={{ minWidth: 0 }}>
          <EuiText size="s" className="eui-textTruncate">
            <EuiLink
              color="text"
              className="eui-textTruncate"
              title={title}
              onClick={() => onInvestigationClick(investigation)}
              {...getEbtProps({
                action: NIGHTSHIFT_EBT_ACTIONS.VIEW_INVESTIGATION,
                element: NIGHTSHIFT_EBT_ELEMENTS.INVESTIGATIONS_LIST,
              })}
              data-test-subj={`nightshiftInvestigationsTableTitle-${investigation.id}`}
            >
              {title}
            </EuiLink>
          </EuiText>
          {investigation.metadata.summary && (
            <EuiText
              size="xs"
              color="subdued"
              className="eui-textTruncate"
              title={investigation.metadata.summary}
            >
              {investigation.metadata.summary}
            </EuiText>
          )}
        </EuiFlexGroup>
      );
    },
  },
  {
    field: 'created_at',
    name: t.columnCreated,
    sortable: true,
    width: '12%',
    truncateText: true,
    render: (value: string) => <DateCell value={value} />,
  },
  {
    field: 'updated_at',
    name: t.columnUpdated,
    sortable: true,
    width: '14%',
    truncateText: true,
    render: (value: string) => <DateCell value={value} />,
  },
  ...(renderRowActions
    ? [
        {
          name: (
            <EuiScreenReaderOnly>
              <span>{t.columnActions}</span>
            </EuiScreenReaderOnly>
          ),
          width: '64px',
          align: 'right' as const,
          render: (investigation: InvestigationSummary) => renderRowActions(investigation),
        },
      ]
    : []),
];
