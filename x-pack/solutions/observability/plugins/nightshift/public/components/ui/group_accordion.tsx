/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiAccordion,
  EuiBadge,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiPanel,
  EuiText,
  EuiToolTip,
  useEuiTheme,
  type IconType,
} from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import React from 'react';

/**
 * A group of rows as a bordered, rounded card with a header: chevron, the group's icon, its name
 * and count, a quiet breakdown (an icon and a muted number per item, wording in a tooltip), a thin
 * bar, and an "Open entry" icon that shows on hover. Shared by the wiki and the Teams and Services
 * lists, so a group looks the same wherever it is.
 */

/** Items shown on a header before "+N". */
export const MAX_GROUP_ITEMS = 4;
/** Rows a group shows before "Show N more". */
export const GROUP_PAGE_SIZE = 10;

export interface GroupBreakdownItem {
  key: string;
  icon: IconType;
  /** The full wording, "35 postmortems", for the tooltip and screen readers. */
  label: string;
  count: number;
  onClick?: () => void;
  testSubject?: string;
}

export interface BarSegment {
  key: string;
  count: number;
  color: string;
}

/** The mix as one thin, soft stacked bar. */
export const StackedBar = ({
  segments,
  label,
  height = 4,
}: {
  segments: BarSegment[];
  label: string;
  height?: number;
}) => {
  const { euiTheme } = useEuiTheme();
  const total = segments.reduce((sum, { count }) => sum + count, 0);
  return (
    <span
      role="img"
      aria-label={label}
      className={css`
        display: flex;
        inline-size: 100%;
        block-size: ${height}px;
        border-radius: ${height / 2}px;
        overflow: hidden;
        opacity: 0.7;
        background: ${euiTheme.colors.borderBaseSubdued};
      `}
    >
      {total > 0
        ? segments
            .filter(({ count }) => count > 0)
            .map(({ key, count, color }) => (
              <span key={key} style={{ flexGrow: count, background: color }} />
            ))
        : null}
    </span>
  );
};

const stopped = (handler?: () => void) => (event: React.SyntheticEvent) => {
  // The header toggles the card; its own buttons do something else.
  event.stopPropagation();
  handler?.();
};

export interface GroupCardProps {
  /** Unique, for the accordion. */
  id: string;
  /** The prefix of the test ids: `${testSubject}-${value}` and so on. */
  testSubject: string;
  value: string;
  isOpen: boolean;
  onToggle: (open: boolean) => void;
  /** The group's icon or badge. */
  icon?: React.ReactNode;
  label: string;
  count: number;
  filterLabel: string;
  isFiltered?: boolean;
  onFilter?: () => void;
  openEntryLabel?: string;
  onOpenEntry?: () => void;
  items?: GroupBreakdownItem[];
  /** Buttons after the name ("Confirm all 9"); a click on them does not toggle the card. */
  actions?: React.ReactNode;
  /** Said of the group as a whole in its tooltip, e.g. "9 services, 35 postmortems". */
  summary?: string;
  bar?: React.ReactNode;
  /** The rows, drawn only while open. */
  children?: React.ReactNode;
  /** How many rows there are, for "Show N more". */
  total?: number;
  expanded?: boolean;
  onShowMore?: () => void;
}

export const GroupCard = ({
  id,
  testSubject,
  value,
  isOpen,
  onToggle,
  icon,
  label,
  count,
  filterLabel,
  isFiltered = false,
  onFilter,
  openEntryLabel,
  onOpenEntry,
  items = [],
  actions,
  summary,
  bar,
  children,
  total = 0,
  expanded = false,
  onShowMore,
}: GroupCardProps) => {
  const { euiTheme } = useEuiTheme();
  const shown = items.filter(({ count: n }) => n > 0).slice(0, MAX_GROUP_ITEMS);
  const more = items.filter(({ count: n }) => n > 0).slice(MAX_GROUP_ITEMS);
  return (
    <EuiPanel
      hasBorder
      hasShadow={false}
      paddingSize="s"
      className={css`
        margin-block-end: ${euiTheme.size.s};
        .nightshiftGroupOpenEntry {
          opacity: 0;
        }
        &:hover .nightshiftGroupOpenEntry,
        .nightshiftGroupOpenEntry:focus-visible {
          opacity: 1;
        }
      `}
      data-test-subj={`${testSubject}-${value}`}
    >
      <EuiAccordion
        id={id}
        buttonElement="div"
        forceState={isOpen ? 'open' : 'closed'}
        onToggle={onToggle}
        arrowProps={{ 'data-test-subj': `${testSubject}Toggle-${value}` }}
        buttonContent={
          <EuiToolTip content={summary} position="top">
            <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
              {icon ? <EuiFlexItem grow={false}>{icon}</EuiFlexItem> : null}
              <EuiFlexItem grow={false}>
                <EuiToolTip content={filterLabel}>
                  <button
                    type="button"
                    aria-pressed={isFiltered}
                    aria-label={`${filterLabel} (${count})`}
                    onClick={stopped(onFilter)}
                    data-test-subj={`${testSubject}Filter-${value}`}
                    className={css`
                      display: inline-flex;
                      align-items: center;
                      gap: 6px;
                      text-align: start;
                      &:hover strong {
                        text-decoration: underline;
                      }
                    `}
                  >
                    <EuiText size="s" component="span">
                      <strong>{label}</strong>
                    </EuiText>
                    <EuiBadge color={isFiltered ? 'primary' : 'hollow'}>{count}</EuiBadge>
                  </button>
                </EuiToolTip>
              </EuiFlexItem>
              {onOpenEntry ? (
                <EuiFlexItem grow={false}>
                  <EuiButtonIcon
                    iconType="symlink"
                    size="xs"
                    color="text"
                    className="nightshiftGroupOpenEntry"
                    aria-label={openEntryLabel ?? label}
                    onClick={stopped(onOpenEntry)}
                    data-test-subj={`${testSubject}Open-${value}`}
                  />
                </EuiFlexItem>
              ) : null}
              {actions ? (
                <EuiFlexItem grow={false}>
                  {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions */}
                  <span
                    onClick={stopped()}
                    onKeyDown={(event) => event.stopPropagation()}
                    data-test-subj={`${testSubject}Actions-${value}`}
                  >
                    {actions}
                  </span>
                </EuiFlexItem>
              ) : null}
              {shown.map((item) => (
                <EuiFlexItem grow={false} key={item.key}>
                  <EuiToolTip content={item.label}>
                    <button
                      type="button"
                      aria-label={item.label}
                      onClick={stopped(item.onClick)}
                      data-test-subj={item.testSubject}
                      className={css`
                        display: inline-flex;
                        align-items: center;
                        gap: 3px;
                        color: ${euiTheme.colors.textSubdued};
                        font-size: ${euiTheme.size.m};
                        &:hover {
                          color: ${euiTheme.colors.text};
                        }
                      `}
                    >
                      <EuiIcon type={item.icon} size="s" color="subdued" aria-hidden />
                      <span>{item.count}</span>
                    </button>
                  </EuiToolTip>
                </EuiFlexItem>
              ))}
              {more.length > 0 ? (
                <EuiFlexItem grow={false}>
                  <EuiToolTip
                    content={more.map((item) => (
                      <div key={item.key}>{item.label}</div>
                    ))}
                  >
                    <EuiText
                      size="xs"
                      color="subdued"
                      tabIndex={0}
                      data-test-subj={`${testSubject}More-items-${value}`}
                    >
                      {`+${more.length}`}
                    </EuiText>
                  </EuiToolTip>
                </EuiFlexItem>
              ) : null}
              {bar ? (
                <EuiFlexItem
                  grow={false}
                  className={css`
                    inline-size: 96px;
                    margin-inline-start: auto;
                  `}
                >
                  {bar}
                </EuiFlexItem>
              ) : null}
            </EuiFlexGroup>
          </EuiToolTip>
        }
        paddingSize="none"
      >
        {isOpen ? children : null}
        {isOpen && total > GROUP_PAGE_SIZE && onShowMore ? (
          <EuiButtonEmpty
            size="xs"
            onClick={onShowMore}
            data-test-subj={`${testSubject}More-${value}`}
          >
            {expanded
              ? i18n.translate('xpack.nightshift.groupCard.fewer', { defaultMessage: 'Show fewer' })
              : i18n.translate('xpack.nightshift.groupCard.more', {
                  defaultMessage: 'Show {count} more',
                  values: { count: total - GROUP_PAGE_SIZE },
                })}
          </EuiButtonEmpty>
        ) : null}
      </EuiAccordion>
    </EuiPanel>
  );
};
