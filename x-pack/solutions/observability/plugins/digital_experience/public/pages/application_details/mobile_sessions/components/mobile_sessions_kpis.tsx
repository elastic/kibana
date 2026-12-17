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
import { i18n } from '@kbn/i18n';
import type {
  MobileSessionListKpiCounts,
  MobileSessionListKpis,
} from '../../../../../common/mobile/sessions';
import type { Formatters } from '../../../../hooks/use_formatters';
import {
  MOBILE_ISSUE_FILTERS,
  type MobileSessionIssueFilter,
} from '../hooks/use_mobile_sessions_query';

type MobileTileId = 'total' | MobileSessionIssueFilter;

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

const rateDeltaPoints = (
  current: MobileSessionListKpiCounts,
  previous: MobileSessionListKpiCounts,
  tile: MobileSessionIssueFilter
): number | null => {
  if (current.totalSessions === 0 || previous.totalSessions === 0) return null;
  const currentRate = (countOf(current, tile) / current.totalSessions) * 100;
  const previousRate = (countOf(previous, tile) / previous.totalSessions) * 100;
  return Math.round((currentRate - previousRate) * 10) / 10;
};

const totalDeltaPercent = (
  current: MobileSessionListKpiCounts,
  previous: MobileSessionListKpiCounts
): number | null => {
  if (previous.totalSessions === 0) return null;
  return ((current.totalSessions - previous.totalSessions) / previous.totalSessions) * 100;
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
  const delta = kpis?.previous ? rateDeltaPoints(kpis, kpis.previous, tile) : null;

  return (
    <EuiFlexItem>
      <EuiPanel
        paddingSize="s"
        hasBorder
        hasShadow={false}
        onClick={() => onToggle(tile)}
        color={selected ? 'primary' : 'plain'}
        css={{
          cursor: 'pointer',
          borderColor: selected ? euiTheme.colors.primary : undefined,
        }}
        data-test-subj={`digitalExperienceMobileSessionsTile-${tile}`}
      >
        <EuiFlexGroup
          alignItems="center"
          justifyContent="spaceBetween"
          gutterSize="xs"
          responsive={false}
        >
          <EuiFlexItem grow={false}>
            <EuiCheckbox
              id={checkboxId}
              checked={selected}
              onChange={(event) => {
                event.stopPropagation();
                onToggle(tile);
              }}
              onClick={(event) => event.stopPropagation()}
              label={label}
            />
          </EuiFlexItem>
          {hint && (
            <EuiFlexItem
              grow={false}
              onClick={(event: React.MouseEvent) => event.stopPropagation()}
            >
              <EuiIconTip content={hint} size="s" color="subdued" />
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
        <EuiSpacer size="xs" />
        {isLoading && !kpis ? (
          <EuiSkeletonTitle size="s" />
        ) : (
          <EuiFlexGroup alignItems="baseline" gutterSize="s" responsive={false} wrap>
            <EuiFlexItem grow={false}>
              <EuiTitle size="m">
                <span>{formatters.formatNumber(count)}</span>
              </EuiTitle>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiText size="xs" color="subdued">
                {formatters.formatPercent(rate)}
              </EuiText>
            </EuiFlexItem>
            {delta !== null && delta !== 0 && (
              <EuiFlexItem grow={false}>
                <EuiText
                  size="xs"
                  css={{
                    color: delta > 0 ? euiTheme.colors.textDanger : euiTheme.colors.textSuccess,
                    whiteSpace: 'nowrap',
                  }}
                >
                  {i18n.translate('xpack.digitalExperience.mobileSessions.kpis.changePoints', {
                    defaultMessage: '{change} pts',
                    values: { change: formatters.formatSignedNumber(delta) },
                  })}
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
  const totalDelta = kpis?.previous ? totalDeltaPercent(kpis, kpis.previous) : null;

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
              {totalDelta !== null && Math.abs(totalDelta) >= 0.1 && (
                <EuiFlexItem grow={false}>
                  <EuiText size="xs" color="subdued" css={{ whiteSpace: 'nowrap' }}>
                    {i18n.translate('xpack.digitalExperience.mobileSessions.kpis.changePercent', {
                      defaultMessage: '{change} vs prev',
                      values: { change: formatters.formatSignedPercent(totalDelta / 100) },
                    })}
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
