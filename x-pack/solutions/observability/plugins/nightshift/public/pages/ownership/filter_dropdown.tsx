/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButtonEmpty,
  EuiFilterButton,
  EuiFilterGroup,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiLoadingSpinner,
  EuiPopover,
  EuiPopoverFooter,
  EuiSelectable,
  EuiText,
  useEuiTheme,
  type EuiSelectableOption,
} from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import React, { useState } from 'react';
import { groupFilterOptions } from '../../components/ui/grouped_filter';
import { OptionActions } from './option_actions';
import type { OwnershipRecordKind } from './use_confirm_ownership_record';
import { StateMark } from './state_badge';

/**
 * The one filter dropdown the Services and Teams toolbars share: a filter button that reads
 * "Name: value" with a chevron, and a popover list (EuiSelectable) with counts muted on the right.
 * Single choice by default, with an "Any" row; `multiple` makes it a multi-select with an optional
 * footer. It is highlighted only when it is off its default.
 */

export const FILTER_ANY = '__any__';
/** Searchable only above this many options. */
export const FILTER_SEARCH_MIN = 8;
const WIDTH = 280;
const WIDE = 420;

export const ANY_LABEL = i18n.translate('xpack.nightshift.filterDropdown.any', {
  defaultMessage: 'Any',
});

const OTHER_LABEL = i18n.translate('xpack.nightshift.filterDropdown.other', {
  defaultMessage: 'Other',
});

/** What the dropdown says when there is nothing to pick from yet. */
export interface FilterEmptyState {
  title: string;
  description?: string;
  /** A link under the text; give `href` (a real link) or `onClick` (in-app navigation). */
  action?: { label: string; href?: string; onClick?: () => void };
}

export const DEFAULT_EMPTY_STATE: FilterEmptyState = {
  title: i18n.translate('xpack.nightshift.filterDropdown.emptyTitle', {
    defaultMessage: 'Nothing to filter by yet',
  }),
};

const EmptyBlock = ({
  testSubject,
  emptyState,
}: {
  testSubject: string;
  emptyState: FilterEmptyState;
}) => {
  const { euiTheme } = useEuiTheme();
  const { title, description, action } = emptyState;
  return (
    <div
      data-test-subj={`${testSubject}Empty`}
      css={{ padding: euiTheme.size.base, textAlign: 'left' }}
    >
      <EuiText size="s">
        <strong data-test-subj={`${testSubject}EmptyTitle`}>{title}</strong>
        {description ? (
          <p>
            <EuiText size="s" color="subdued" component="span">
              {description}
            </EuiText>
          </p>
        ) : null}
      </EuiText>
      {action ? (
        <EuiText size="s">
          <EuiLink
            href={action.href}
            onClick={action.onClick}
            data-test-subj={`${testSubject}EmptyAction`}
          >
            {action.label}
          </EuiLink>
        </EuiText>
      ) : null}
    </div>
  );
};

const LoadingBlock = ({ testSubject }: { testSubject: string }) => {
  const { euiTheme } = useEuiTheme();
  return (
    <div
      data-test-subj={`${testSubject}Loading`}
      css={{
        padding: euiTheme.size.base,
        display: 'flex',
        alignItems: 'center',
        gap: euiTheme.size.s,
      }}
    >
      <EuiLoadingSpinner size="m" />
      <EuiText size="s" color="subdued">
        {i18n.translate('xpack.nightshift.filterDropdown.loading', {
          defaultMessage: 'Loading…',
        })}
      </EuiText>
    </div>
  );
};

export interface FilterDropdownOption {
  value: string;
  label: string;
  count?: number;
  icon?: React.ReactNode;
  /** With `grouped`: the heading it is listed under. */
  group?: 'confirmed' | 'known' | 'suggested' | 'other';
  /** With `grouped`: listed first, outside both headings (for example "No team"). */
  pinned?: boolean;
  /** A heading row, not a choice ("Recent scans"). Listed where it is, whatever `grouped` says. */
  heading?: boolean;
  /** A muted second line of text after the label, e.g. "9 teams · 140 services". */
  hint?: string;
}

export const FilterDropdown = ({
  label,
  anyLabel = ANY_LABEL,
  options,
  value,
  values,
  multiple = false,
  grouped = false,
  bare = false,
  onOpenChange,
  onChange,
  onChangeMany,
  onClear,
  testSubject,
  searchable: forceSearchable = false,
  wide = false,
  onSearchChange,
  isLoading = false,
  emptyState = DEFAULT_EMPTY_STATE,
  optionActions,
}: {
  label: string;
  anyLabel?: string;
  options: readonly FilterDropdownOption[];
  /** Single choice: the picked value, undefined for Any. */
  value?: string;
  /** Multiple choice: the picked values. */
  values?: readonly string[];
  multiple?: boolean;
  /** List the options under Active and Discovered headings (a mark on each option tells confirmed from known) (with `group` on each). */
  grouped?: boolean;
  /** No filter group of its own: the caller puts several in one EuiFilterGroup bar. */
  bare?: boolean;
  /** Told when the list opens or closes, so its options can be fetched on first open. */
  onOpenChange?: (isOpen: boolean) => void;
  onChange?: (value: string | undefined) => void;
  onChangeMany?: (values: string[]) => void;
  /** Multiple choice: shows a Clear link in the footer while something is picked. */
  onClear?: () => void;
  testSubject: string;
  /** Always show the search box. With `onSearchChange` the options are searched by the caller. */
  searchable?: boolean;
  wide?: boolean;
  /** The search text changed; the caller replaces `options` with what matches (async search). */
  onSearchChange?: (search: string) => void;
  isLoading?: boolean;
  /** Shown instead of the list when there are no options at all. */
  emptyState?: FilterEmptyState;
  /** Options are teams or services: each known one gets View, each suggested one also Confirm. */
  optionActions?: OwnershipRecordKind;
}) => {
  const [isOpen, setIsOpenState] = useState(false);
  const [searchText, setSearchText] = useState('');
  const changeSearch = (text: string) => {
    setSearchText(text);
    onSearchChange?.(text);
  };
  const setIsOpen = (next: boolean | ((open: boolean) => boolean)) => {
    const value = typeof next === 'function' ? next(isOpen) : next;
    setIsOpenState(value);
    if (!value) {
      setSearchText('');
    }
    onOpenChange?.(value);
  };
  const chosen = multiple ? (values ?? []) : value !== undefined ? [value] : [];
  const picked = chosen
    .map((id) => options.find((option) => option.value === id)?.label ?? id)
    .filter(Boolean);
  const toItem = (option: FilterDropdownOption): EuiSelectableOption =>
    option.heading
      ? ({
          key: option.value,
          label: option.label,
          isGroupLabel: true,
          'data-test-subj': `${testSubject}Heading-${option.value}`,
        } as EuiSelectableOption)
      : toChoice(option);
  // Only records have a state: "No team" and values nothing records have no actions.
  const hasActions = (option: FilterDropdownOption) =>
    optionActions !== undefined &&
    !option.pinned &&
    (option.group === 'confirmed' || option.group === 'known' || option.group === 'suggested');
  const toChoice = (option: FilterDropdownOption): EuiSelectableOption => ({
    key: option.value,
    label: option.label,
    title: option.label,
    // Grouped options carry their state as a small mark; others their own icon.
    prepend:
      option.icon ??
      (grouped &&
      (option.group === 'confirmed' || option.group === 'known' || option.group === 'suggested') ? (
        <StateMark state={option.group} testSubject={`${testSubject}Mark-${option.value}`} />
      ) : undefined),
    append:
      option.count !== undefined || option.hint || hasActions(option) ? (
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap={false}>
          {option.count !== undefined || option.hint ? (
            <EuiFlexItem grow={false}>
              <EuiText size="xs" color="subdued">
                {[option.hint, option.count]
                  .filter((part) => part !== undefined && part !== '')
                  .join(' · ')}
              </EuiText>
            </EuiFlexItem>
          ) : null}
          {optionActions && hasActions(option) ? (
            <EuiFlexItem grow={false}>
              <OptionActions
                kind={optionActions}
                id={option.value}
                name={option.label}
                suggested={option.group === 'suggested'}
                testSubject={testSubject}
                onView={() => setIsOpen(false)}
              />
            </EuiFlexItem>
          ) : null}
        </EuiFlexGroup>
      ) : undefined,
    checked: chosen.includes(option.value) ? 'on' : undefined,
    'data-test-subj': `${testSubject}Option-${option.value}`,
  });
  const listed: EuiSelectableOption[] = grouped
    ? [
        ...options.filter(({ pinned }) => pinned).map(toItem),
        ...groupedItems(options.filter(({ pinned }) => !pinned)),
      ]
    : options.map(toItem);
  function groupedItems(rest: readonly FilterDropdownOption[]): EuiSelectableOption[] {
    // "Other" is for values nothing records (no mark): listed last under a plain heading.
    const others = rest.filter(({ group }) => group === 'other');
    const otherItems: EuiSelectableOption[] =
      others.length === 0
        ? []
        : [
            {
              key: 'group-other',
              label: OTHER_LABEL,
              isGroupLabel: true,
            } as EuiSelectableOption,
            ...[...others]
              .sort((a, b) => (b.count ?? 0) - (a.count ?? 0) || a.label.localeCompare(b.label))
              .map(toItem),
          ];
    const withHeadings = groupFilterOptions(
      rest
        .filter(({ group }) => group !== 'other')
        .map((option) => ({
          ...option,
          group: option.group as 'confirmed' | 'known' | 'suggested',
          count: option.count ?? 0,
        }))
    ).flatMap(({ group, label: heading, options: inGroup }) =>
      inGroup.length === 0
        ? []
        : [
            {
              key: `group-${group}`,
              label: heading,
              isGroupLabel: true,
              'data-test-subj': `${testSubject}Group-${group}`,
            } as EuiSelectableOption,
            ...inGroup.map(toItem),
          ]
    );
    return [...withHeadings, ...otherItems];
  }
  const items: EuiSelectableOption[] = multiple
    ? listed
    : [
        {
          key: FILTER_ANY,
          label: anyLabel,
          checked: chosen.length === 0 ? 'on' : undefined,
          'data-test-subj': `${testSubject}Option-${FILTER_ANY}`,
        },
        ...listed,
      ];
  // EuiSelectable drops group headings that do not match the search; keep the heading of every
  // group that still has a matching option, and only those.
  const optionMatcher = ({
    option,
    normalizedSearchValue,
  }: {
    option: EuiSelectableOption;
    normalizedSearchValue: string;
  }) => {
    // Searched by the caller: what it lists matches already.
    if (onSearchChange) {
      return true;
    }
    if (!option.isGroupLabel) {
      return option.label.toLowerCase().includes(normalizedSearchValue);
    }
    const start = items.findIndex(({ key }) => key === option.key);
    return items
      .slice(start + 1)
      .some(
        (next, offset, rest) =>
          !rest.slice(0, offset).some(({ isGroupLabel }) => isGroupLabel) &&
          !next.isGroupLabel &&
          next.label.toLowerCase().includes(normalizedSearchValue)
      );
  };
  const searchable = forceSearchable || options.length > FILTER_SEARCH_MIN;
  const searching = searchText.trim().length > 0;
  // Nothing exists at all (not "the search found nothing"): no list, search row or footer.
  const noOptions = options.length === 0 && !searching;
  const noMatches = (
    <EuiText
      size="s"
      color="subdued"
      css={{ padding: 12 }}
      data-test-subj={`${testSubject}NoMatches`}
    >
      {i18n.translate('xpack.nightshift.filterDropdown.noMatches', {
        defaultMessage: "No matches for ''{search}''",
        values: { search: searchText.trim() },
      })}{' '}
      <EuiLink onClick={() => changeSearch('')} data-test-subj={`${testSubject}ClearSearch`}>
        {i18n.translate('xpack.nightshift.filterDropdown.clearSearch', {
          defaultMessage: 'Clear search',
        })}
      </EuiLink>
    </EuiText>
  );
  const popover = (
    <EuiPopover
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      panelPaddingSize="none"
      anchorPosition="downLeft"
      button={
        <EuiFilterButton
          iconType="chevronSingleDown"
          isSelected={isOpen}
          hasActiveFilters={chosen.length > 0}
          // Several picked: the number is a badge, as in the alerts filter bar.
          numActiveFilters={chosen.length > 1 ? chosen.length : undefined}
          aria-label={label}
          onClick={() => setIsOpen((open) => !open)}
          data-test-subj={testSubject}
        >
          {chosen.length === 0 ? (
            <>
              {label}: <span css={{ opacity: 0.6 }}>{anyLabel}</span>
            </>
          ) : chosen.length === 1 ? (
            // A long team name is cut short so it can't widen the filter bar.
            <span
              title={`${label}: ${picked[0]}`}
              css={{
                display: 'inline-block',
                maxWidth: 160,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                verticalAlign: 'bottom',
              }}
            >{`${label}: ${picked[0]}`}</span>
          ) : (
            label
          )}
        </EuiFilterButton>
      }
    >
      {noOptions ? (
        <div
          style={{ width: WIDTH }}
          className={css`
            max-width: 90vw;
          `}
          data-test-subj={`${testSubject}Panel`}
        >
          {isLoading ? (
            <LoadingBlock testSubject={testSubject} />
          ) : (
            <EmptyBlock testSubject={testSubject} emptyState={emptyState} />
          )}
        </div>
      ) : (
        <EuiSelectable
          aria-label={label}
          emptyMessage={noMatches}
          noMatchesMessage={noMatches}
          {...(searchable
            ? {
                searchable: true as const,
                searchProps: {
                  compressed: true,
                  placeholder: i18n.translate('xpack.nightshift.filterDropdown.search', {
                    defaultMessage: 'Search {label}',
                    values: { label: label.toLowerCase() },
                  }),
                  'data-test-subj': `${testSubject}Search`,
                  value: searchText,
                  onChange: changeSearch,
                },
              }
            : {})}
          options={items}
          isLoading={isLoading}
          optionMatcher={optionMatcher}
          singleSelection={multiple ? false : 'always'}
          listProps={{ isVirtualized: false, bordered: false, rowHeight: 32 }}
          onChange={(next) => {
            if (multiple) {
              onChangeMany?.(
                next
                  .filter(({ checked, isGroupLabel }) => checked === 'on' && !isGroupLabel)
                  .map(({ key }) => key as string)
              );
              return;
            }
            const choice = next.find(({ checked }) => checked === 'on');
            onChange?.(choice && choice.key !== FILTER_ANY ? choice.key : undefined);
            setIsOpen(false);
          }}
        >
          {(list, search) => (
            <div
              data-test-subj={`${testSubject}Panel`}
              style={{ width: grouped || wide ? WIDE : WIDTH }}
              className={css`
                max-width: 90vw;
              `}
            >
              {search ? (
                <div
                  className={css`
                    padding: 8px;
                  `}
                >
                  {search}
                </div>
              ) : null}
              <div
                className={css`
                  max-block-size: 320px;
                  overflow-y: auto;
                `}
              >
                {list}
              </div>
            </div>
          )}
        </EuiSelectable>
      )}
      {multiple && onClear && !noOptions && chosen.length > 0 ? (
        <EuiPopoverFooter paddingSize="s" data-test-subj={`${testSubject}Footer`}>
          <div
            className={css`
              display: flex;
              align-items: center;
              justify-content: flex-end;
              gap: 12px;
            `}
          >
            <EuiButtonEmpty
              size="xs"
              flush="right"
              onClick={onClear}
              data-test-subj={`${testSubject}Clear`}
            >
              {i18n.translate('xpack.nightshift.filterDropdown.clear', {
                defaultMessage: 'Clear',
              })}
            </EuiButtonEmpty>
          </div>
        </EuiPopoverFooter>
      ) : null}
    </EuiPopover>
  );
  return bare ? (
    popover
  ) : (
    <EuiFilterGroup data-test-subj={`${testSubject}Group`}>{popover}</EuiFilterGroup>
  );
};
