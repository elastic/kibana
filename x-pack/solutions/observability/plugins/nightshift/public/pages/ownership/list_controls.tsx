/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiBadge,
  EuiFieldSearch,
  EuiFilterButton,
  EuiFilterGroup,
  EuiFlexGroup,
  EuiFlexItem,
  EuiToolTip,
} from '@elastic/eui';
import type { OwnershipStatus } from '@kbn/nightshift-investigations-plugin/common';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import React, { useCallback, useMemo } from 'react';
import { useHistory, useLocation } from 'react-router-dom';
import { GroupedFilter, type GroupedFilterOption } from '../../components/ui/grouped_filter';
import { PopoverSelect } from '../knowledge/popover_select';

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
  onChange,
  testSubject,
}: {
  query: string;
  placeholder: string;
  toggles: Array<{
    key: string;
    label: string;
    isOn: boolean;
    count?: number;
    /** What the toggle means, on hover. */
    tooltip?: string;
  }>;
  dropdowns: DropdownFilter[];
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
          <EuiToolTip key={toggle.key} content={toggle.tooltip}>
            <EuiFilterButton
              withNext={toggle !== toggles[toggles.length - 1]}
              hasActiveFilters={toggle.isOn}
              isToggle
              isSelected={toggle.isOn}
              numFilters={toggle.count}
              onClick={() => onChange({ [toggle.key]: toggle.isOn ? undefined : '1' })}
              data-test-subj={`${testSubject}Toggle-${toggle.key}`}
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
