/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useRef } from 'react';
import { EuiBadge, EuiFlexGroup, EuiFlexItem, EuiText, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { SESSION_KIND_COUNT } from '../../../../entity_analytics/components/ai_security/translations';
import type { SessionKind } from '../../../../../common/entity_analytics/ai_security/sessions/session_summary';
import type { DayCount } from './daily_counts';

const ID = 'xpack.securitySolution.flyout.entity.aiAsset.dailyBars';
const t = (id: string, defaultMessage: string, values?: Record<string, string | number>) =>
  i18n.translate(`${ID}.${id}`, { defaultMessage, values });

export const DAILY_BARS_TEST_ID = 'aiAssetDailyBars';
const BAR_HEIGHT = 56;

/** What the chart counts, in the plural, as the source's own unit. Mixed kinds are sessions. */
export const getUnit = (kind: SessionKind | undefined): string => {
  switch (kind) {
    case 'conversation':
      return t('unit.conversation', 'conversations');
    case 'agent_run':
      return t('unit.agentRun', 'agent runs');
    case 'mcp_connection':
      return t('unit.mcp', 'MCP connections');
    case 'endpoint_launch':
      return t('unit.launch', 'launches');
    default:
      return t('unit.session', 'sessions');
  }
};

const formatDay = (day: string, options: Intl.DateTimeFormatOptions): string => {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year, month - 1, date).toLocaleDateString(undefined, options);
};

/**
 * One bar a day: the sessions that started that day, split into those with an alert or finding and those without.
 * Each day is a button. Arrow keys move between days, and choosing a day filters the list under the chart.
 * Nothing here says a day is unusual: it shows counts.
 */
export const AssetDailyBars = ({
  days,
  kind,
  selected,
  onSelect,
}: {
  days: readonly DayCount[];
  /** The kind of every session, when they share one. */
  kind?: SessionKind;
  selected?: string;
  onSelect: (day: string | undefined) => void;
}) => {
  const { euiTheme } = useEuiTheme();
  const unit = getUnit(kind);
  const group = useRef<HTMLDivElement>(null);
  const max = Math.max(
    1,
    ...days.map(({ withEvidence, withoutEvidence }) => withEvidence + withoutEvidence)
  );
  const focusable =
    selected ??
    days.find(({ withEvidence, withoutEvidence }) => withEvidence + withoutEvidence > 0)?.day ??
    days[0]?.day;

  const move = (event: React.KeyboardEvent) => {
    const buttons = [...(group.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const target = {
      ArrowRight: at + 1,
      ArrowLeft: at - 1,
      Home: 0,
      End: buttons.length - 1,
    }[event.key];
    if (target === undefined || at < 0) return;
    event.preventDefault();
    buttons[Math.min(Math.max(target, 0), buttons.length - 1)]?.focus();
  };

  return (
    <div data-test-subj={DAILY_BARS_TEST_ID}>
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
        <EuiFlexItem grow={false}>
          <EuiText size="xs">
            <strong>
              {t('title', '{unit} per day', { unit: unit[0].toUpperCase() + unit.slice(1) })}
            </strong>
          </EuiText>
        </EuiFlexItem>
        {selected && (
          <EuiFlexItem grow={false}>
            <EuiBadge
              color="hollow"
              iconType="cross"
              iconSide="right"
              iconOnClick={() => onSelect(undefined)}
              iconOnClickAriaLabel={t('clear', 'Show all days')}
              data-test-subj="aiAssetDailyBarsSelected"
            >
              {formatDay(selected, { month: 'short', day: 'numeric' })}
            </EuiBadge>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
      <div
        ref={group}
        role="toolbar"
        tabIndex={-1}
        aria-label={t('group', '{unit} per day, the last {count} days', {
          unit,
          count: days.length,
        })}
        onKeyDown={move}
        css={{
          display: 'flex',
          alignItems: 'flex-end',
          gap: 2,
          height: BAR_HEIGHT,
          marginTop: euiTheme.size.s,
        }}
      >
        {days.map(({ day, withEvidence, withoutEvidence }) => {
          const total = withEvidence + withoutEvidence;
          const isSelected = day === selected;
          const label = t('bar', '{day}: {count}, {withEvidence} with an alert or finding', {
            day: formatDay(day, { weekday: 'short', month: 'short', day: 'numeric' }),
            count: kind
              ? SESSION_KIND_COUNT(kind, total)
              : t('count.sessions', '{total, plural, one {# session} other {# sessions}}', {
                  total,
                }),
            withEvidence,
          });
          return (
            <button
              key={day}
              type="button"
              aria-label={label}
              aria-pressed={isSelected}
              title={label}
              tabIndex={day === focusable ? 0 : -1}
              onClick={() => onSelect(isSelected ? undefined : day)}
              data-test-subj={`aiAssetDailyBar-${day}`}
              css={{
                flex: '1 1 0',
                minWidth: 0,
                height: '100%',
                padding: 0,
                border: 0,
                background: isSelected ? euiTheme.colors.backgroundBaseHighlighted : 'transparent',
                borderRadius: euiTheme.border.radius.small,
                cursor: 'pointer',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'flex-end',
                '&:hover': { background: euiTheme.colors.backgroundBaseInteractiveHover },
                '&:focus-visible': {
                  outline: `${euiTheme.border.width.thick} solid ${euiTheme.colors.primary}`,
                  outlineOffset: 1,
                },
              }}
            >
              {/* A day with nothing keeps a hairline, so it reads as a zero and not as a missing day. */}
              {total === 0 && (
                <span css={{ height: 1, background: euiTheme.colors.lightShade, width: '100%' }} />
              )}
              {withEvidence > 0 && (
                <span
                  css={{
                    height: `${(withEvidence / max) * 100}%`,
                    background: euiTheme.colors.danger,
                    width: '100%',
                    minHeight: 2,
                  }}
                />
              )}
              {withoutEvidence > 0 && (
                <span
                  css={{
                    height: `${(withoutEvidence / max) * 100}%`,
                    background: euiTheme.colors.mediumShade,
                    width: '100%',
                    minHeight: 2,
                  }}
                />
              )}
            </button>
          );
        })}
      </div>
      <EuiFlexGroup
        gutterSize="m"
        alignItems="center"
        responsive={false}
        wrap
        css={{ marginTop: 4 }}
      >
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued">
            {formatDay(days[0].day, { month: 'short', day: 'numeric' })}
            {' – '}
            {formatDay(days[days.length - 1].day, { month: 'short', day: 'numeric' })}
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued">
            <span
              css={{
                display: 'inline-block',
                width: 8,
                height: 8,
                background: euiTheme.colors.danger,
                marginInlineEnd: 4,
              }}
            />
            {t('legend.evidence', 'With an alert or finding')}
            <span
              css={{
                display: 'inline-block',
                width: 8,
                height: 8,
                background: euiTheme.colors.mediumShade,
                marginInline: '8px 4px',
              }}
            />
            {t('legend.none', 'Without')}
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
    </div>
  );
};
