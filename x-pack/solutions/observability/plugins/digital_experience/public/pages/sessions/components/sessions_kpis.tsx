/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiButtonEmpty,
  EuiCheckbox,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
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
import { getEbtProps } from '@kbn/ebt-click';
import type { SessionListKpis } from '../../../../common/sessions';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, SESSIONS_EBT_ELEMENTS } from '../../../ebt_constants';
import type { Formatters } from '../../../hooks/use_formatters';
import {
  ISSUE_TILES,
  countOfTile,
  tileChange,
  type IssueTile,
  type TileChange,
} from '../../../utils/sessions_kpi_changes';

const TILES = ['total', ...ISSUE_TILES] as const;

const ISSUES: Record<IssueTile, { label: string; hint?: string; ebtElement: string }> = {
  jsErrors: {
    label: i18n.translate('xpack.digitalExperience.sessions.kpis.withJsErrorsLabel', {
      defaultMessage: 'With JS errors',
    }),
    ebtElement: SESSIONS_EBT_ELEMENTS.ERRORS_FILTER,
  },
  failedRequests: {
    label: i18n.translate('xpack.digitalExperience.sessions.kpis.withFailedRequestsLabel', {
      defaultMessage: 'With failed requests',
    }),
    ebtElement: SESSIONS_EBT_ELEMENTS.FAILED_REQUESTS_FILTER,
  },
  frustration: {
    label: i18n.translate('xpack.digitalExperience.sessions.kpis.withFrustrationLabel', {
      defaultMessage: 'With frustration signals',
    }),
    hint: i18n.translate('xpack.digitalExperience.sessions.kpis.withFrustrationHint', {
      defaultMessage:
        'Sessions with a rage, dead or error click. Needs EDOT Browser with frustration detection.',
    }),
    ebtElement: SESSIONS_EBT_ELEMENTS.FRUSTRATION_FILTER,
  },
};

const changeText = (
  { unit, amount }: TileChange,
  { formatSignedPercent, formatSignedNumber }: Formatters
): string =>
  unit === 'percent'
    ? i18n.translate('xpack.digitalExperience.sessions.kpis.changePercent', {
        defaultMessage: '{change} vs prev',
        values: { change: formatSignedPercent(amount) },
      })
    : i18n.translate('xpack.digitalExperience.sessions.kpis.changePoints', {
        defaultMessage: '{change} pts',
        values: { change: formatSignedNumber(amount) },
      });

/** How a tile moved against the previous period, in the colour of what that means for the tile. */
export function TileChangeLabel({
  change,
  isTotal,
  formatters,
  'data-test-subj': dataTestSubj,
}: {
  change: TileChange;
  /** The tile of all sessions, whose change is neither good nor bad. */
  isTotal: boolean;
  formatters: Formatters;
  'data-test-subj': string;
}) {
  const { euiTheme } = useEuiTheme();
  const { direction } = change;
  // More sessions is neither good nor bad; more of an issue is worse.
  const color =
    direction === 0 || isTotal
      ? euiTheme.colors.textSubdued
      : direction > 0
        ? euiTheme.colors.textDanger
        : euiTheme.colors.textSuccess;
  return (
    <span css={{ color, whiteSpace: 'nowrap' }} data-test-subj={dataTestSubj}>
      {changeText(change, formatters)}
    </span>
  );
}

function IssueCheckbox({
  id,
  tile,
  checked,
  onSelect,
}: {
  id: string;
  tile: IssueTile;
  checked: boolean;
  onSelect: (tile: IssueTile) => void;
}) {
  const { label, hint, ebtElement } = ISSUES[tile];
  return (
    <>
      <EuiCheckbox
        id={id}
        data-test-subj={`digitalExperienceSessionsIssue-${tile}`}
        checked={checked}
        onChange={() => onSelect(tile)}
        aria-describedby={`${id}-metrics`}
        {...getEbtProps({
          action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
          element: ebtElement,
        })}
      />
      {/* Stretch the label over the panel, leaving the help icon independently interactive. */}
      <label
        htmlFor={id}
        css={{
          cursor: 'pointer',
          '&::after': { content: '""', position: 'absolute', inset: 0 },
        }}
      >
        {label}
      </label>
      {hint && (
        <span css={{ position: 'relative' }}>
          <EuiIconTip
            iconProps={{ 'data-test-subj': 'digitalExperienceSessionsFrustrationHint' }}
            aria-label={i18n.translate('xpack.digitalExperience.sessions.kpis.frustrationInfo', {
              defaultMessage: 'About frustration signals',
            })}
            content={hint}
            type="info"
            size="s"
          />
        </span>
      )}
    </>
  );
}

export function SessionsKpis({
  kpis,
  selected,
  matching,
  isLoading,
  formatters,
  onSelect,
  onClear,
}: {
  kpis: SessionListKpis | undefined;
  selected: readonly IssueTile[];
  matching: number | undefined;
  isLoading: boolean;
  formatters: Formatters;
  onSelect: (tile: IssueTile) => void;
  onClear: () => void;
}) {
  const { euiTheme } = useEuiTheme();
  const groupId = useGeneratedHtmlId();
  const { formatNumber, formatKpiPercent } = formatters;
  const total = kpis?.totalSessions;

  return (
    <div role="group" aria-labelledby={groupId} data-test-subj="digitalExperienceSessionsKpis">
      <EuiFlexGroup
        gutterSize="s"
        responsive={false}
        alignItems="center"
        wrap
        css={{ minBlockSize: euiTheme.size.xxl }}
      >
        <EuiFlexItem grow={false}>
          <EuiText size="s">
            <strong id={groupId}>
              {i18n.translate('xpack.digitalExperience.sessions.kpis.filterLabel', {
                defaultMessage: 'Filter by issue',
              })}
            </strong>
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiText size="xs" color="subdued">
            {i18n.translate('xpack.digitalExperience.sessions.kpis.matchLabel', {
              defaultMessage: 'Match all selected',
            })}
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued" role="status">
            {selected.length > 0 &&
              !isLoading &&
              matching !== undefined &&
              total !== undefined &&
              i18n.translate('xpack.digitalExperience.sessions.kpis.matches', {
                defaultMessage:
                  '{matching} of {total} {count, plural, one {session} other {sessions}}',
                values: {
                  matching: formatNumber(matching),
                  total: formatNumber(total),
                  count: total,
                },
              })}
          </EuiText>
        </EuiFlexItem>
        {selected.length > 0 && (
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              data-test-subj="digitalExperienceSessionsClearIssues"
              size="xs"
              iconType="cross"
              onClick={onClear}
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.CLEAR_FILTERS,
                element: SESSIONS_EBT_ELEMENTS.CLEAR_ISSUES,
              })}
            >
              {i18n.translate('xpack.digitalExperience.sessions.kpis.clearLabel', {
                defaultMessage: 'Clear issue filters',
              })}
            </EuiButtonEmpty>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
      <EuiFlexGroup gutterSize="s" responsive={false} wrap>
        {TILES.map((tile) => {
          const id = `${groupId}-${tile}`;
          const isSelected = tile !== 'total' && selected.includes(tile);
          const count = kpis ? countOfTile(kpis, tile) : undefined;
          const change = tileChange(kpis, tile);
          return (
            <EuiFlexItem key={tile} css={{ minWidth: 180 }}>
              <EuiPanel
                hasBorder
                paddingSize="m"
                color={isSelected ? 'primary' : 'plain'}
                css={{
                  position: 'relative',
                  outline: isSelected
                    ? `${euiTheme.border.width.thin} solid ${euiTheme.colors.primary}`
                    : undefined,
                  ...(tile !== 'total' && {
                    '&:hover': { borderColor: euiTheme.colors.primary },
                  }),
                }}
                data-test-subj={`digitalExperienceSessionsKpi-${tile}`}
              >
                <EuiText
                  size="s"
                  color={isSelected ? 'default' : 'subdued'}
                  css={{ display: 'flex', alignItems: 'center', gap: euiTheme.size.s }}
                >
                  {tile !== 'total' ? (
                    <IssueCheckbox id={id} tile={tile} checked={isSelected} onSelect={onSelect} />
                  ) : (
                    <>
                      <EuiIcon type="users" size="s" aria-hidden={true} />
                      {i18n.translate('xpack.digitalExperience.sessions.kpis.totalLabel', {
                        defaultMessage: 'All sessions',
                      })}
                    </>
                  )}
                </EuiText>
                <EuiSpacer size="s" />
                <EuiFlexGroup
                  id={`${id}-metrics`}
                  gutterSize="s"
                  alignItems="baseline"
                  responsive={false}
                  wrap
                  css={{ minBlockSize: 32 }}
                >
                  <EuiFlexItem grow={false}>
                    {isLoading && !kpis ? (
                      <EuiSkeletonTitle size="m" css={{ inlineSize: 60 }} />
                    ) : (
                      <EuiTitle size="m">
                        <span data-test-subj={`digitalExperienceSessionsKpiValue-${tile}`}>
                          {count === undefined ? '—' : formatNumber(count)}
                        </span>
                      </EuiTitle>
                    )}
                  </EuiFlexItem>
                  {tile !== 'total' && total ? (
                    <EuiFlexItem grow={false}>
                      <EuiText size="s" color="subdued">
                        {formatKpiPercent((count ?? 0) / total)}
                      </EuiText>
                    </EuiFlexItem>
                  ) : null}
                  {change && (
                    <EuiFlexItem grow={false}>
                      <EuiText size="xs">
                        <TileChangeLabel
                          change={change}
                          isTotal={tile === 'total'}
                          formatters={formatters}
                          data-test-subj={`digitalExperienceSessionsTileChange-${tile}`}
                        />
                      </EuiText>
                    </EuiFlexItem>
                  )}
                </EuiFlexGroup>
              </EuiPanel>
            </EuiFlexItem>
          );
        })}
      </EuiFlexGroup>
    </div>
  );
}
