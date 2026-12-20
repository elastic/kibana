/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiCheckbox,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIconTip,
  EuiPanel,
  EuiSkeletonTitle,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import {
  DIGITAL_EXPERIENCE_EBT_ACTIONS,
  MOBILE_SESSIONS_EBT_ELEMENTS,
} from '../../../../ebt_constants';
import type {
  MobileSessionListKpiCounts,
  MobileSessionListKpis,
} from '../../../../../common/mobile/sessions';
import type { Formatters } from '../../../../hooks/use_formatters';
import { kpiChange } from '../../../../utils/sessions_kpi_changes';
import { TileChangeLabel } from '../../../sessions/components/sessions_kpis';
import {
  MOBILE_ISSUE_FILTERS,
  type MobileSessionIssueFilter,
} from '../hooks/use_mobile_sessions_query';

type MobileTileId = 'total' | MobileSessionIssueFilter;

const ISSUE_EBT_ELEMENTS: Record<MobileSessionIssueFilter, string> = {
  crashes: MOBILE_SESSIONS_EBT_ELEMENTS.CRASHES_FILTER,
  freezes: MOBILE_SESSIONS_EBT_ELEMENTS.FREEZES_FILTER,
  errors: MOBILE_SESSIONS_EBT_ELEMENTS.ERRORS_FILTER,
  failedRequests: MOBILE_SESSIONS_EBT_ELEMENTS.FAILED_REQUESTS_FILTER,
};

const ISSUE_META: Record<MobileSessionIssueFilter, { label: string; hint?: string }> = {
  crashes: {
    label: i18n.translate('xpack.digitalExperience.mobileSessions.kpis.crashedLabel', {
      defaultMessage: 'Crashed',
    }),
  },
  freezes: {
    label: i18n.translate('xpack.digitalExperience.mobileSessions.kpis.freezesLabel', {
      defaultMessage: 'With ANR / hang',
    }),
    hint: i18n.translate('xpack.digitalExperience.mobileSessions.kpis.freezesHint', {
      defaultMessage: 'Sessions with an Android ANR or an iOS main-thread hang.',
    }),
  },
  errors: {
    label: i18n.translate('xpack.digitalExperience.mobileSessions.kpis.errorsLabel', {
      defaultMessage: 'With errors',
    }),
    hint: i18n.translate('xpack.digitalExperience.mobileSessions.kpis.errorsHint', {
      defaultMessage: 'Sessions with at least one recorded exception (handled or crash).',
    }),
  },
  failedRequests: {
    label: i18n.translate('xpack.digitalExperience.mobileSessions.kpis.failedRequestsLabel', {
      defaultMessage: 'With failed requests',
    }),
  },
};

const countOf = (counts: MobileSessionListKpiCounts, tile: MobileTileId): number => {
  switch (tile) {
    case 'total':
      return counts.totalSessions;
    case 'crashes':
      return counts.sessionsWithCrashes;
    case 'freezes':
      return counts.sessionsWithFreezes;
    case 'errors':
      return counts.sessionsWithErrors;
    case 'failedRequests':
      return counts.sessionsWithFailedRequests;
  }
};

function IssueTileCard({
  tile,
  kpis,
  selected,
  isLoading,
  formatters,
  onToggle,
}: {
  tile: MobileSessionIssueFilter;
  kpis: MobileSessionListKpis | undefined;
  selected: boolean;
  isLoading: boolean;
  formatters: Formatters;
  onToggle: (tile: MobileSessionIssueFilter) => void;
}) {
  const { euiTheme } = useEuiTheme();
  const checkboxId = useGeneratedHtmlId({ prefix: `mobileSessionsKpi-${tile}` });
  const { label, hint } = ISSUE_META[tile];
  const count = kpis ? countOf(kpis, tile) : 0;
  const rate = kpis && kpis.totalSessions > 0 ? count / kpis.totalSessions : 0;
  const change = kpiChange(kpis, (counts) => countOf(counts, tile));

  return (
    <EuiFlexItem>
      {/* Not a button: the tile holds a checkbox and a help icon. Its label stretches over the panel, so a click anywhere on it toggles the issue, and the help icon stays its own control. */}
      <EuiPanel
        paddingSize="s"
        hasBorder
        hasShadow={false}
        color={selected ? 'primary' : 'plain'}
        css={{
          position: 'relative',
          borderColor: selected ? euiTheme.colors.primary : undefined,
          '&:hover': { borderColor: euiTheme.colors.primary },
        }}
        data-test-subj={`digitalExperienceMobileSessionsTile-${tile}`}
      >
        <EuiText
          size="s"
          color={selected ? 'default' : 'subdued'}
          css={{ display: 'flex', alignItems: 'center', gap: euiTheme.size.s }}
        >
          <EuiCheckbox
            id={checkboxId}
            checked={selected}
            onChange={() => onToggle(tile)}
            aria-describedby={`${checkboxId}-metrics`}
            data-test-subj={`digitalExperienceMobileSessionsIssue-${tile}`}
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
              element: ISSUE_EBT_ELEMENTS[tile],
            })}
          />
          <label
            htmlFor={checkboxId}
            css={{
              cursor: 'pointer',
              '&::after': { content: '""', position: 'absolute', inset: 0 },
            }}
          >
            {label}
          </label>
          {hint && (
            <span css={{ position: 'relative' }}>
              <EuiIconTip content={hint} size="s" color="subdued" />
            </span>
          )}
        </EuiText>
        <EuiSpacer size="xs" />
        {isLoading && !kpis ? (
          <EuiSkeletonTitle size="s" />
        ) : (
          <EuiFlexGroup
            id={`${checkboxId}-metrics`}
            alignItems="baseline"
            gutterSize="s"
            responsive={false}
            wrap
          >
            <EuiFlexItem grow={false}>
              <EuiTitle size="m">
                <span>{formatters.formatNumber(count)}</span>
              </EuiTitle>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiText size="xs" color="subdued">
                {formatters.formatKpiPercent(rate)}
              </EuiText>
            </EuiFlexItem>
            {change && (
              <EuiFlexItem grow={false}>
                <EuiText size="xs">
                  <TileChangeLabel
                    change={change}
                    isTotal={false}
                    formatters={formatters}
                    data-test-subj={`digitalExperienceMobileSessionsTileChange-${tile}`}
                  />
                </EuiText>
              </EuiFlexItem>
            )}
          </EuiFlexGroup>
        )}
      </EuiPanel>
    </EuiFlexItem>
  );
}

export function MobileSessionsKpis({
  kpis,
  selectedIssues,
  isLoading,
  formatters,
  onToggleIssue,
  onClearIssues,
}: {
  kpis: MobileSessionListKpis | undefined;
  selectedIssues: readonly MobileSessionIssueFilter[];
  isLoading: boolean;
  formatters: Formatters;
  onToggleIssue: (issue: MobileSessionIssueFilter) => void;
  onClearIssues: () => void;
}) {
  const { euiTheme } = useEuiTheme();
  const allSelected = selectedIssues.length === 0;
  const totalChange = kpiChange(kpis, 'total');

  return (
    <EuiFlexGroup gutterSize="s" responsive data-test-subj="digitalExperienceMobileSessionsKpis">
      <EuiFlexItem>
        <EuiPanel
          paddingSize="s"
          hasBorder
          hasShadow={false}
          onClick={allSelected ? undefined : onClearIssues}
          color={allSelected ? 'primary' : 'plain'}
          css={{
            cursor: allSelected ? 'default' : 'pointer',
            borderColor: allSelected ? euiTheme.colors.primary : undefined,
          }}
          data-test-subj="digitalExperienceMobileSessionsTile-total"
          {...getEbtProps({
            action: DIGITAL_EXPERIENCE_EBT_ACTIONS.CLEAR_FILTERS,
            element: MOBILE_SESSIONS_EBT_ELEMENTS.ALL_SESSIONS_TILE,
          })}
        >
          <EuiText size="s" color="subdued">
            {i18n.translate('xpack.digitalExperience.mobileSessions.kpis.allSessionsLabel', {
              defaultMessage: 'All sessions',
            })}
          </EuiText>
          <EuiSpacer size="xs" />
          {isLoading && !kpis ? (
            <EuiSkeletonTitle size="s" />
          ) : (
            <EuiFlexGroup alignItems="baseline" gutterSize="s" responsive={false} wrap>
              <EuiFlexItem grow={false}>
                <EuiTitle size="m">
                  <span>{formatters.formatNumber(kpis?.totalSessions ?? 0)}</span>
                </EuiTitle>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiText
                  size="xs"
                  color="subdued"
                  data-test-subj="digitalExperienceMobileSessionsUsers"
                >
                  {i18n.translate('xpack.digitalExperience.mobileSessions.kpis.usersCount', {
                    defaultMessage: '{count} users',
                    values: { count: formatters.formatNumber(kpis?.totalUsers ?? 0) },
                  })}
                </EuiText>
              </EuiFlexItem>
              {totalChange && (
                <EuiFlexItem grow={false}>
                  <EuiText size="xs">
                    <TileChangeLabel
                      change={totalChange}
                      isTotal
                      formatters={formatters}
                      data-test-subj="digitalExperienceMobileSessionsTileChange-total"
                    />
                  </EuiText>
                </EuiFlexItem>
              )}
            </EuiFlexGroup>
          )}
        </EuiPanel>
      </EuiFlexItem>

      {MOBILE_ISSUE_FILTERS.map((tile) => (
        <IssueTileCard
          key={tile}
          tile={tile}
          kpis={kpis}
          selected={selectedIssues.includes(tile)}
          isLoading={isLoading}
          formatters={formatters}
          onToggle={onToggleIssue}
        />
      ))}
    </EuiFlexGroup>
  );
}
