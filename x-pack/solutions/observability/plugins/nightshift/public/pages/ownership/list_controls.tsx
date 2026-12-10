/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiBadge,
  EuiButton,
  EuiButtonIcon,
  EuiFieldSearch,
  EuiFilterGroup,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiText,
  EuiToolTip,
} from '@elastic/eui';
import type { OwnershipStatus } from '@kbn/nightshift-investigations-plugin/common';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import React, { useCallback, useMemo, useState } from 'react';
import { useHistory, useLocation } from 'react-router-dom';
import { useElementWidth } from '../knowledge/wiki/use_element_width';
import { useCopyInstructions } from '../../chat/use_copy_instructions';
import { AgentActionMenu } from '../../components/ui/agent_action_menu';
import { useAskNightshiftMessage } from '../knowledge/wiki/use_ask_nightshift';
import {
  FilterDropdown,
  type FilterDropdownOption,
  type FilterEmptyState,
} from './filter_dropdown';
import { oneLine } from './flyout_section';

/** Shared by the Teams and Services lists: filters live in the URL, so a view can be shared. */

export const ANY = '__any__';

export const useUrlParams = () => {
  const { search } = useLocation();
  const history = useHistory();
  const params = useMemo(() => new URLSearchParams(search), [search]);
  const set = useCallback(
    (
      changes: Record<string, string | undefined>,
      /** Push a history entry (opening or closing a flyout), so Back undoes it. Filters replace. */
      { push = false, hash }: { push?: boolean; hash?: string } = {}
    ) => {
      const next = new URLSearchParams(history.location.search);
      for (const [key, value] of Object.entries(changes)) {
        if (value === undefined || value === '' || value === ANY) {
          next.delete(key);
        } else {
          next.set(key, value);
        }
      }
      const location = { search: next.toString(), ...(hash !== undefined ? { hash } : {}) };
      if (push) {
        history.push(location);
      } else {
        history.replace(location);
      }
    },
    [history]
  );
  return { params, set };
};

/** The name column never gets narrower than this; the table scrolls sideways before it does. */
export const NAME_MIN_WIDTH = 220;

/**
 * Below this width (a list beside an open flyout, or a small window) the lists show only the name,
 * the state and what to review, and the toolbar buttons become icons.
 */
export const COMPACT_LIST_WIDTH = 720;

export const isCompactList = (width: number | undefined): boolean =>
  width !== undefined && width < COMPACT_LIST_WIDTH;

/** The list's own width (not the window's), so it follows a flyout pushing it aside. */
export const useListLayout = () => {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const width = useElementWidth(element);
  return { ref: setElement, width, compact: isCompactList(width) };
};

const PERCENT_COLUMN_MIN_WIDTH = 240;

/**
 * The smallest width a table can take before its name column would be squeezed: the fixed widths
 * of the other columns plus the name's minimum (and the checkbox column when there is one).
 */
export const tableMinWidth = (columns: readonly object[], withSelection = false): number =>
  columns.reduce((sum: number, column) => {
    const { width } = column as { width?: string | number };
    // A percentage column (To review) shares what is left; it never needs less than this.
    const own =
      typeof width === 'number'
        ? width
        : width?.endsWith('%')
          ? PERCENT_COLUMN_MIN_WIDTH
          : parseInt(width ?? '', 10) || 0;
    return sum + own;
  }, 0) +
  NAME_MIN_WIDTH +
  (withSelection ? 40 : 0);

/** A name in a list's first column: one line, an ellipsis, the full name on hover. */
export const ListName = ({
  name,
  onClick,
  testSubject,
}: {
  name: string;
  onClick: () => void;
  testSubject: string;
}) => (
  <EuiLink onClick={onClick} title={name} css={oneLine} data-test-subj={testSubject}>
    {name}
  </EuiLink>
);

/** A list shortcut that opens the Nightshift agent with a draft about the rows it names. */
export const AskListShortcut = ({
  label,
  message,
  testSubject,
}: {
  label: string;
  message: string;
  testSubject: string;
}) => {
  const ask = useAskNightshiftMessage();
  const copy = useCopyInstructions();
  return (
    <AgentActionMenu
      onTalk={ask ? () => ask(message) : undefined}
      onCopy={() => copy(message, 'owners')}
      button={(toggle) => (
        <EuiText size="xs">
          <EuiLink onClick={toggle} data-test-subj={testSubject}>
            <EuiIcon type="sparkles" size="s" aria-hidden /> {label}
          </EuiLink>
        </EuiText>
      )}
    />
  );
};

/** A toolbar button that becomes an icon button, with its label as tooltip, when space is short. */
export const ToolbarButton = ({
  compact,
  label,
  iconType,
  onClick,
  color = 'primary',
  testSubject,
}: {
  compact: boolean;
  label: string;
  iconType: string;
  onClick: () => void;
  color?: 'primary' | 'text';
  testSubject: string;
}) =>
  compact ? (
    <EuiToolTip content={label} disableScreenReaderOutput>
      <EuiButtonIcon
        display="base"
        size="s"
        color={color}
        iconType={iconType}
        aria-label={label}
        onClick={onClick}
        data-test-subj={testSubject}
      />
    </EuiToolTip>
  ) : (
    <EuiButton
      size="s"
      color={color}
      iconType={iconType}
      onClick={onClick}
      data-test-subj={testSubject}
    >
      {label}
    </EuiButton>
  );

export interface DropdownFilter {
  key: string;
  label: string;
  value: string | undefined;
  options: FilterDropdownOption[];
  /** Flat list with a state mark on each ownership option (Team / Service). */
  grouped?: boolean;
  emptyState?: FilterEmptyState;
  /** The options are still being fetched: a spinner, never the empty state. */
  isLoading?: boolean;
  /** Options are teams or services: View on each, Confirm on suggested ones. */
  optionActions?: 'team' | 'service';
}

export const NEEDS_REVIEW_LABEL = i18n.translate('xpack.nightshift.ownershipPages.needsReview', {
  defaultMessage: 'Needs review',
});

/** The Review dropdown: Any, or Needs review with how many rows need it. `review=1` in the URL. */
export const reviewDropdown = (count: number): DropdownFilter['options'] => [
  { value: '1', label: NEEDS_REVIEW_LABEL, count },
];

/**
 * Search, then the filter dropdowns, all the same (regular) height. The search takes the free width
 * (at least 280px); the dropdowns sit in one row beside it and wrap to a second row below it only
 * when space runs out.
 */
export const ListFilterBar = ({
  query,
  placeholder,
  dropdowns,
  extra,
  onChange,
  testSubject,
}: {
  query: string;
  placeholder: string;
  dropdowns: DropdownFilter[];
  /** More filters after the dropdowns (the Source multi-select). */
  extra?: React.ReactNode;
  onChange: (changes: Record<string, string | undefined>) => void;
  testSubject: string;
}) => (
  <EuiFlexGroup
    gutterSize="s"
    alignItems="center"
    wrap
    responsive={false}
    data-test-subj={`${testSubject}FilterBar`}
  >
    <EuiFlexItem
      css={css`
        flex: 1 1 280px;
        min-inline-size: 280px;
      `}
    >
      {/* The same regular height as the filter buttons beside it. */}
      <EuiFieldSearch
        fullWidth
        placeholder={placeholder}
        value={query}
        onChange={(event) => onChange({ q: event.target.value })}
        isClearable
        data-test-subj={`${testSubject}Search`}
      />
    </EuiFlexItem>
    <EuiFlexItem
      grow={false}
      css={css`
        @media (max-width: ${FILTER_WRAP_WIDTH}px) {
          flex-basis: 100%;
        }
      `}
    >
      {/* One filter bar, as on the alerts page: the buttons share a group with thin dividers. */}
      <EuiFilterGroup data-test-subj={`${testSubject}Filters`}>
        {dropdowns.map((dropdown) => (
          <FilterDropdown
            key={dropdown.key}
            bare
            label={dropdown.label}
            options={dropdown.options}
            grouped={dropdown.grouped}
            emptyState={dropdown.emptyState}
            isLoading={dropdown.isLoading}
            optionActions={dropdown.optionActions}
            value={dropdown.value}
            onChange={(value) => onChange({ [dropdown.key]: value })}
            testSubject={`${testSubject}Filter-${dropdown.key}`}
          />
        ))}
        {extra}
      </EuiFilterGroup>
    </EuiFlexItem>
  </EuiFlexGroup>
);

/** Below this window width the filter dropdowns drop to a row of their own under the search. */
export const FILTER_WRAP_WIDTH = 900;

export const STATUS_LABELS: Record<'suggested' | 'accepted' | 'dismissed', string> = {
  suggested: i18n.translate('xpack.nightshift.ownershipPages.status.suggested', {
    defaultMessage: 'Discovered',
  }),
  accepted: i18n.translate('xpack.nightshift.ownershipPages.status.accepted', {
    defaultMessage: 'Accepted',
  }),
  dismissed: i18n.translate('xpack.nightshift.ownershipPages.status.dismissed', {
    defaultMessage: 'Dismissed',
  }),
};

/** Accepted solid, suggested dashed, as everywhere else in Nightshift. */
export const StatusBadge = ({ status }: { status: OwnershipStatus }) => {
  const shown = status === 'confirmed' ? 'accepted' : status;
  return (
    <EuiBadge
      color={shown === 'accepted' ? 'success' : 'hollow'}
      css={
        shown === 'suggested'
          ? css`
              border-style: dashed;
            `
          : undefined
      }
      data-test-subj={`nightshiftStatus-${shown}`}
    >
      {STATUS_LABELS[shown]}
    </EuiBadge>
  );
};
