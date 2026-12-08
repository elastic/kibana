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
  EuiFilterButton,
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
import { GroupedFilter, type GroupedFilterOption } from '../../components/ui/grouped_filter';
import { PopoverSelect } from '../knowledge/popover_select';
import { useElementWidth } from '../knowledge/wiki/use_element_width';
import { useAskNightshiftMessage } from '../knowledge/wiki/use_ask_nightshift';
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

/**
 * The smallest width a table can take before its name column would be squeezed: the fixed widths
 * of the other columns plus the name's minimum (and the checkbox column when there is one).
 */
export const tableMinWidth = (columns: readonly object[], withSelection = false): number =>
  columns.reduce((sum: number, column) => {
    const { width } = column as { width?: string | number };
    return sum + (typeof width === 'number' ? width : parseInt(width ?? '', 10) || 0);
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
  return ask ? (
    <EuiText size="xs">
      <EuiLink onClick={() => ask(message)} data-test-subj={testSubject}>
        <EuiIcon type="sparkles" size="s" aria-hidden /> {label}
      </EuiLink>
    </EuiText>
  ) : null;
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
  options: Array<{ value: string; label: string; icon?: React.ReactNode; count?: number }>;
  /** Options split under Confirmed and Suggested, with badges and counts (Team, Service). */
  grouped?: GroupedFilterOption[];
}

export const NEEDS_REVIEW_LABEL = i18n.translate('xpack.nightshift.ownershipPages.needsReview', {
  defaultMessage: 'Needs review',
});

const ANY_LABEL = i18n.translate('xpack.nightshift.ownershipPages.any', { defaultMessage: 'Any' });

/** Search, toggles (Needs review, Unowned) and EUI dropdowns, in one row. */
export const ListFilterBar = ({
  query,
  placeholder,
  toggles,
  dropdowns,
  extra,
  onChange,
  testSubject,
}: {
  query: string;
  placeholder: string;
  toggles: Array<{
    key: string;
    /** The value the toggle sets; two toggles may share a key (In data, Not in data). */
    value?: string;
    label: string;
    isOn: boolean;
    count?: number;
    /** What the toggle means, on hover. */
    tooltip?: string;
  }>;
  dropdowns: DropdownFilter[];
  /** More filters after the dropdowns (the Source multi-select). */
  extra?: React.ReactNode;
  onChange: (changes: Record<string, string | undefined>) => void;
  testSubject: string;
}) => (
  <EuiFlexGroup gutterSize="s" alignItems="center" wrap responsive={false}>
    <EuiFlexItem
      css={css`
        min-inline-size: 220px;
      `}
    >
      <EuiFieldSearch
        compressed
        fullWidth
        placeholder={placeholder}
        value={query}
        onChange={(event) => onChange({ q: event.target.value })}
        isClearable
        data-test-subj={`${testSubject}Search`}
      />
    </EuiFlexItem>
    <EuiFlexItem grow={false}>
      <EuiFilterGroup compressed>
        {toggles.map((toggle) => (
          <EuiToolTip key={`${toggle.key}-${toggle.value ?? ''}`} content={toggle.tooltip}>
            <EuiFilterButton
              withNext={toggle !== toggles[toggles.length - 1]}
              hasActiveFilters={toggle.isOn}
              isToggle
              isSelected={toggle.isOn}
              numFilters={toggle.count}
              onClick={() =>
                onChange({ [toggle.key]: toggle.isOn ? undefined : (toggle.value ?? '1') })
              }
              data-test-subj={`${testSubject}Toggle-${toggle.key}${
                toggle.value ? `-${toggle.value}` : ''
              }`}
            >
              {toggle.label}
            </EuiFilterButton>
          </EuiToolTip>
        ))}
      </EuiFilterGroup>
    </EuiFlexItem>
    {dropdowns.map((dropdown) => (
      <EuiFlexItem grow={false} key={dropdown.key}>
        {dropdown.grouped ? (
          <GroupedFilter
            label={dropdown.label}
            anyLabel={ANY_LABEL}
            options={dropdown.grouped}
            value={dropdown.value}
            onChange={(value) => onChange({ [dropdown.key]: value })}
            testSubject={`${testSubject}Filter-${dropdown.key}`}
          />
        ) : (
          <PopoverSelect<string>
            label={dropdown.label}
            options={[{ value: ANY, label: ANY_LABEL }, ...dropdown.options]}
            value={dropdown.value ?? ANY}
            onChange={(value) => onChange({ [dropdown.key]: value })}
            testSubject={`${testSubject}Filter-${dropdown.key}`}
          />
        )}
      </EuiFlexItem>
    ))}
    {extra ? <EuiFlexItem grow={false}>{extra}</EuiFlexItem> : null}
  </EuiFlexGroup>
);

export const STATUS_LABELS: Record<'suggested' | 'accepted' | 'dismissed', string> = {
  suggested: i18n.translate('xpack.nightshift.ownershipPages.status.suggested', {
    defaultMessage: 'Suggested',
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
