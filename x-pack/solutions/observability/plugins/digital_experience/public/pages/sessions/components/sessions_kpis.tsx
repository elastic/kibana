/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiIconTip,
  EuiPanel,
  EuiSkeletonTitle,
  EuiText,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { getEbtProps } from '@kbn/ebt-click';
import type { SessionListKpis } from '../../../../common/sessions';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, SESSIONS_EBT_ELEMENTS } from '../../../ebt_constants';
import type { Formatters } from '../../../hooks/use_formatters';
import {
  SESSIONS_TILE_IDS,
  countOfTile,
  tileChange,
  type SessionsTileId,
  type TileChange,
} from '../../../utils/sessions_kpi_changes';

const TILES: Record<
  SessionsTileId,
  { label: string; icon: string; hint?: string; ebtElement: string }
> = {
  total: {
    label: i18n.translate('xpack.digitalExperience.sessions.kpis.totalLabel', {
      defaultMessage: 'Sessions',
    }),
    icon: 'users',
    ebtElement: SESSIONS_EBT_ELEMENTS.TILE_TOTAL,
  },
  jsErrors: {
    label: i18n.translate('xpack.digitalExperience.sessions.kpis.withJsErrorsLabel', {
      defaultMessage: 'With JS errors',
    }),
    icon: 'bug',
    ebtElement: SESSIONS_EBT_ELEMENTS.ERRORS_FILTER,
  },
  failedRequests: {
    label: i18n.translate('xpack.digitalExperience.sessions.kpis.withFailedRequestsLabel', {
      defaultMessage: 'With failed requests',
    }),
    icon: 'warning',
    ebtElement: SESSIONS_EBT_ELEMENTS.FAILED_REQUESTS_FILTER,
  },
  frustration: {
    label: i18n.translate('xpack.digitalExperience.sessions.kpis.withFrustrationLabel', {
      defaultMessage: 'Frustrated',
    }),
    icon: 'faceSad',
    hint: i18n.translate('xpack.digitalExperience.sessions.kpis.withFrustrationHint', {
      defaultMessage:
        'Sessions with a rage, dead or error click. Needs EDOT Browser with frustration detection.',
    }),
    ebtElement: SESSIONS_EBT_ELEMENTS.FRUSTRATION_FILTER,
  },
};

export type SessionsTileSelection = SessionsTileId;

// The arrow gives the direction, so the amount has no sign.
const changeText = (
  { unit, amount }: TileChange,
  { formatKpiPercent, formatDecimal }: Formatters
): string =>
  unit === 'percent'
    ? i18n.translate('xpack.digitalExperience.sessions.kpis.changePercent', {
        defaultMessage: '{change} vs prev',
        values: { change: formatKpiPercent(Math.abs(amount)) },
      })
    : i18n.translate('xpack.digitalExperience.sessions.kpis.changePoints', {
        defaultMessage: '{change} pts',
        values: { change: formatDecimal(Math.abs(amount), 1).replace(/[.,]0$/, '') },
      });

function TileChangeLabel({
  change,
  tile,
  formatters,
}: {
  change: TileChange;
  tile: SessionsTileId;
  formatters: Formatters;
}) {
  const { euiTheme } = useEuiTheme();
  const { direction } = change;
  // More sessions is neither good nor bad; more of an issue is worse.
  const color =
    direction === 0 || tile === 'total'
      ? euiTheme.colors.textSubdued
      : direction > 0
        ? euiTheme.colors.textDanger
        : euiTheme.colors.textSuccess;
  const icon = direction === 0 ? 'minus' : direction > 0 ? 'sortUp' : 'sortDown';
  return (
    <span
      css={{ color, whiteSpace: 'nowrap' }}
      data-test-subj={`digitalExperienceSessionsTileChange-${tile}`}
    >
      <EuiIcon type={icon} size="s" aria-hidden={true} /> {changeText(change, formatters)}
    </span>
  );
}

export function SessionsKpis({
  kpis,
  selected,
  isLoading,
  formatters,
  onSelect,
}: {
  kpis: SessionListKpis | undefined;
  /** The tile whose sessions the list shows; the first one shows all of them. */
  selected: SessionsTileId;
  isLoading: boolean;
  formatters: Formatters;
  onSelect: (tile: SessionsTileId) => void;
}) {
  const { formatNumber, formatKpiPercent } = formatters;
  const total = kpis?.totalSessions;

  return (
    <EuiFlexGroup
      gutterSize="s"
      responsive={false}
      wrap
      data-test-subj="digitalExperienceSessionsKpis"
    >
      {SESSIONS_TILE_IDS.map((tile) => {
        const { label, icon, hint, ebtElement } = TILES[tile];
        const isSelected = tile === selected;
        const count = kpis ? countOfTile(kpis, tile) : undefined;
        const change = tileChange(kpis, tile);
        return (
          <EuiFlexItem key={tile} css={{ minWidth: 180 }}>
            <EuiPanel
              hasBorder
              paddingSize="s"
              color={isSelected ? 'primary' : 'plain'}
              onClick={() => onSelect(tile)}
              aria-pressed={isSelected}
              data-test-subj={`digitalExperienceSessionsKpi-${tile}`}
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
                element: ebtElement,
              })}
            >
              <EuiText size="s" color={isSelected ? 'default' : 'subdued'}>
                <EuiIcon type={icon} size="s" aria-hidden={true} /> {label}{' '}
                {hint && <EuiIconTip content={hint} type="info" size="s" />}
              </EuiText>
              <EuiFlexGroup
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
                      <TileChangeLabel change={change} tile={tile} formatters={formatters} />
                    </EuiText>
                  </EuiFlexItem>
                )}
              </EuiFlexGroup>
            </EuiPanel>
          </EuiFlexItem>
        );
      })}
    </EuiFlexGroup>
  );
}
