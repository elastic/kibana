/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiBadge,
  EuiFlexGroup,
  EuiLink,
  EuiScreenReaderOnly,
  EuiSkeletonRectangle,
  EuiText,
  EuiToolTip,
  useEuiTheme,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import { SEVERITY_COLORS, SEVERITY_LABELS } from '@kbn/agentic-investigations-common';
import type {
  InvestigationSeverity,
  InvestigationSummary,
} from '@kbn/agentic-investigations-plugin/common';
import { getEbtProps } from '@kbn/ebt-click';
import { FormattedRelative } from '@kbn/i18n-react';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';
import {
  InvestigatingStatusDots,
  InvestigationGradientLabel,
} from '../../../components/entities/investigation/investigation_status_badge';
import { TABLE_TRANSLATIONS as t } from './translations';

const MAX_VISIBLE_IMPACTED = 1;
const ENTITY_BADGE_MAX_WIDTH = 120;

const ImpactCell = ({ investigation }: { investigation: InvestigationSummary }) => {
  const { euiTheme } = useEuiTheme();
  if (investigation.in_progress) {
    return (
      <EuiSkeletonRectangle
        width="120px"
        height="20px"
        borderRadius="m"
        isLoading
        contentAriaLabel={t.impactPending}
      />
    );
  }
  const names = (investigation.impact?.entities ?? []).map(({ name, id }) => name ?? id);
  if (names.length === 0) {
    return (
      <EuiText size="s" color="subdued">
        {'—'}
      </EuiText>
    );
  }
  const hidden = names.slice(MAX_VISIBLE_IMPACTED);
  return (
    <div css={{ display: 'flex', alignItems: 'center', gap: euiTheme.size.xs, minWidth: 0 }}>
      {names.slice(0, MAX_VISIBLE_IMPACTED).map((name) => (
        <EuiBadge key={name} color="hollow" css={{ minWidth: 0, maxWidth: ENTITY_BADGE_MAX_WIDTH }}>
          {name}
        </EuiBadge>
      ))}
      {hidden.length > 0 && (
        <EuiToolTip content={hidden.join(', ')}>
          <EuiBadge
            color="hollow"
            tabIndex={0}
            aria-label={t.impactMore(hidden.length)}
            css={{ marginInlineStart: 0 }}
            data-test-subj="nightshiftInvestigationsTableImpactMore"
          >
            {`+${hidden.length}`}
          </EuiBadge>
        </EuiToolTip>
      )}
    </div>
  );
};

const DateCell = ({ value }: { value: string }) => (
  <EuiText size="xs" color="subdued" css={{ whiteSpace: 'nowrap' }}>
    <FormattedRelative value={value} />
  </EuiText>
);

const UpdatedCell = ({ investigation }: { investigation: InvestigationSummary }) => {
  const { euiTheme } = useEuiTheme();
  return (
    <span css={{ display: 'inline-flex', alignItems: 'center', gap: euiTheme.size.xs }}>
      <DateCell value={investigation.updated_at} />
      {investigation.in_progress && (
        <>
          <EuiText size="xs" color="subdued" component="span" aria-hidden>
            {'•'}
          </EuiText>
          <InvestigationGradientLabel>{t.running}</InvestigationGradientLabel>
          <InvestigatingStatusDots />
        </>
      )}
    </span>
  );
};

export const SEVERITY_COLUMN_FIELD = 'metadata' as const;

export const getInvestigationsTableColumns = ({
  onInvestigationClick,
  onSeverityClick,
  renderAssignees,
  renderRowActions,
}: {
  onInvestigationClick: (investigation: InvestigationSummary) => void;
  onSeverityClick: (severity: InvestigationSeverity) => void;
  renderAssignees: (investigation: InvestigationSummary) => React.ReactNode;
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
    field: 'impact',
    name: t.columnImpact,
    width: '15%',
    render: (_impact: unknown, investigation) => <ImpactCell investigation={investigation} />,
  },
  {
    field: SEVERITY_COLUMN_FIELD,
    name: t.columnSeverity,
    sortable: true,
    width: '10%',
    render: (_metadata: unknown, { metadata: { severity } }) =>
      severity ? (
        <EuiBadge
          color={SEVERITY_COLORS[severity]}
          onClick={() => onSeverityClick(severity)}
          onClickAriaLabel={t.filterBySeverity(SEVERITY_LABELS[severity])}
          {...getEbtProps({
            action: NIGHTSHIFT_EBT_ACTIONS.FILTER_INVESTIGATIONS,
            element: NIGHTSHIFT_EBT_ELEMENTS.INVESTIGATIONS_LIST,
            detail: 'severityBadge',
          })}
        >
          {SEVERITY_LABELS[severity]}
        </EuiBadge>
      ) : (
        <EuiBadge color="hollow">{t.noSeverity}</EuiBadge>
      ),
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
    render: (_value: string, investigation) => <UpdatedCell investigation={investigation} />,
  },
  {
    field: 'assignees',
    name: t.columnAssignee,
    width: '12%',
    render: (_assignees: unknown, investigation) => renderAssignees(investigation),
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
