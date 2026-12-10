/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButton,
  EuiButtonEmpty,
  EuiEmptyPrompt,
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
  type EuiSelectableOption,
} from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import React, { useEffect, useRef, useState } from 'react';
import { OptionActions } from '../../pages/ownership/option_actions';
import type { OwnershipRecordKind } from '../../pages/ownership/use_confirm_ownership_record';
import { StateMark } from '../../pages/ownership/state_badge';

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
  const { title, description, action } = emptyState;
  return (
    <div data-test-subj={`${testSubject}Empty`}>
      <EuiEmptyPrompt
        titleSize="xs"
        paddingSize="m"
        title={<h3 data-test-subj={`${testSubject}EmptyTitle`}>{title}</h3>}
        body={description ? <p>{description}</p> : undefined}
        actions={
          action ? (
            <EuiButton
              size="s"
              href={action.href}
              onClick={action.onClick}
              data-test-subj={`${testSubject}EmptyAction`}
            >
              {action.label}
            </EuiButton>
          ) : undefined
        }
      />
    </div>
  );
};

/** Same shape as the empty panel, so the popover does not jump when the options arrive. */
const LoadingBlock = ({ testSubject }: { testSubject: string }) => (
  <div data-test-subj={`${testSubject}Loading`}>
    <EuiEmptyPrompt
      titleSize="xs"
      paddingSize="m"
      icon={<EuiLoadingSpinner size="l" />}
      title={
        <h3>
          {i18n.translate('xpack.nightshift.filterDropdown.loading', {
            defaultMessage: 'Loading…',
          })}
        </h3>
      }
    />
  </div>
);

/** Ownership record states that get a StateMark in the list. */
const MARK_STATES = new Set(['confirmed', 'known', 'suggested']);

export interface FilterDropdownOption {
  value: string;
  label: string;
  count?: number;
  icon?: React.ReactNode;
  /** With `grouped`: shown as a state mark beside the name (not as a section heading). */
  group?: 'confirmed' | 'known' | 'suggested' | 'other';
  /** With `grouped`: listed first (for example "No team"). */
  pinned?: boolean;
  /** A heading row, not a choice ("Recent scans"). Listed where it is, whatever `grouped` says. */
  heading?: boolean;
  /** A muted second line of text after the label, e.g. "9 teams · 140 services". */
  hint?: string;
  /** Something clickable after the count, such as a Rescan button. It must stop propagation. */
  action?: React.ReactNode;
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
  createAction,
}: {
  label: string;
  anyLabel?: string;
  options: readonly FilterDropdownOption[];
  /** Single choice: the picked value, undefined for Any. */
  value?: string;
  /** Multiple choice: the picked values. */
  values?: readonly string[];
  multiple?: boolean;
  /** Flat list with a state mark on each option that has `group` (confirmed / known / discovered). */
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
  /** Options are teams or services: each known / suggested record gets View. */
  optionActions?: OwnershipRecordKind;
  /** When the search finds nothing: "Create team", with the typed name. */
  createAction?: { label: string; onCreate: (search: string) => void };
}) => {
  const [isOpen, setIsOpenState] = useState(false);
  const [searchText, setSearchText] = useState('');
  // What was picked when the list opened: those rows are listed first. Ticking one while the list
  // is open does not move it, so rows do not jump under the pointer.
  const [pickedOnOpen, setPickedOnOpen] = useState<readonly string[]>([]);
  // Reposition after loading → list so the panel does not flash at the top-left.
  const popoverRef = useRef<{ positionPopoverFluid: () => void } | null>(null);
  const changeSearch = (text: string) => {
    setSearchText(text);
    onSearchChange?.(text);
  };
  const pickedNow = multiple ? (values ?? []) : value !== undefined ? [value] : [];
  const setIsOpen = (next: boolean | ((open: boolean) => boolean)) => {
    const opening = typeof next === 'function' ? next(isOpen) : next;
    if (opening && !isOpen) {
      setPickedOnOpen(pickedNow);
    }
    setIsOpenState(opening);
    if (!opening) {
      setSearchText('');
    }
    onOpenChange?.(opening);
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
    option.group !== undefined &&
    MARK_STATES.has(option.group);
  const toChoice = (option: FilterDropdownOption): EuiSelectableOption => ({
    key: option.value,
    label: option.label,
    title: option.label,
    // State mark when the option has an ownership state; otherwise any caller-supplied icon.
    prepend:
      option.icon ??
      (grouped && option.group && MARK_STATES.has(option.group) ? (
        <StateMark
          state={option.group as 'confirmed' | 'known' | 'suggested'}
          testSubject={`${testSubject}Mark-${option.value}`}
        />
      ) : undefined),
    append:
      option.count !== undefined || option.hint || option.action || hasActions(option) ? (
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
          {option.action ? <EuiFlexItem grow={false}>{option.action}</EuiFlexItem> : null}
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
  // Flat list: what was picked first, then pinned, then the rest by count then name. State is an
  // icon, not a heading.
  const wasPicked = (option: FilterDropdownOption) => pickedOnOpen.includes(option.value);
  const picks = (list: readonly FilterDropdownOption[]) => list.filter(wasPicked);
  const unpicked = (list: readonly FilterDropdownOption[]) =>
    list.filter((option) => !wasPicked(option));
  const hasHeadings = options.some(({ heading }) => heading);
  const listed: EuiSelectableOption[] = grouped
    ? [
        ...picks(options.filter(({ heading }) => !heading))
          .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)))
          .map(toItem),
        ...unpicked(options.filter(({ pinned }) => pinned)).map(toItem),
        ...unpicked(options.filter(({ pinned, heading }) => !pinned && !heading))
          .sort((a, b) => (b.count ?? 0) - (a.count ?? 0) || a.label.localeCompare(b.label))
          .map(toItem),
        ...options.filter(({ heading }) => heading).map(toItem),
      ]
    : hasHeadings
      ? options.map(toItem)
      : [...picks(options), ...unpicked(options)].map(toItem);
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
  // While the first fetch runs, Team filters still list a pinned "No team" placeholder — that
  // used to skip LoadingBlock and leave EuiSelectable's tiny loading chip mispositioned.
  const onlyPlaceholders =
    options.length > 0 && options.every(({ pinned, heading }) => pinned || heading);
  const showLoadingPanel = isLoading && (noOptions || onlyPlaceholders);
  // Loading / empty / placeholder-only stay compact; wide only when real options need the marks column.
  const panelWidth =
    showLoadingPanel || noOptions || onlyPlaceholders || !(grouped || wide) ? WIDTH : WIDE;
  useEffect(() => {
    if (!isOpen) {
      return;
    }
    // Wait a frame so width/height have painted before re-anchoring (avoids a rightward drift).
    let cancelled = false;
    const frame = window.requestAnimationFrame(() => {
      if (!cancelled) {
        popoverRef.current?.positionPopoverFluid();
      }
    });
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
    };
  }, [isOpen, showLoadingPanel, options.length, panelWidth]);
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
      {createAction && searching ? (
        <div>
          <EuiButtonEmpty
            size="xs"
            flush="left"
            iconType="plusCircle"
            onClick={() => {
              setIsOpen(false);
              createAction.onCreate(searchText.trim());
            }}
            data-test-subj={`${testSubject}Create`}
          >
            {createAction.label}
          </EuiButtonEmpty>
        </div>
      ) : null}
    </EuiText>
  );
  const panelShell = css`
    width: ${panelWidth}px;
    min-width: ${panelWidth}px;
    max-width: 90vw;
    min-block-size: 48px;
  `;
  const popover = (
    <EuiPopover
      // EUI's popover exposes positionPopoverFluid for content-size changes.
      ref={popoverRef as React.RefObject<EuiPopover>}
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      panelPaddingSize="none"
      anchorPosition="downLeft"
      repositionOnScroll
      ownFocus={false}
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
      <div className={panelShell} data-test-subj={`${testSubject}Panel`}>
        {showLoadingPanel || noOptions ? (
          showLoadingPanel || isLoading ? (
            <LoadingBlock testSubject={testSubject} />
          ) : (
            <EmptyBlock testSubject={testSubject} emptyState={emptyState} />
          )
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
              <>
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
                    padding-block: 4px;
                  `}
                >
                  {list}
                </div>
              </>
            )}
          </EuiSelectable>
        )}
        {multiple && onClear && !showLoadingPanel && !noOptions && chosen.length > 0 ? (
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
      </div>
    </EuiPopover>
  );
  return bare ? (
    popover
  ) : (
    <EuiFilterGroup data-test-subj={`${testSubject}Group`}>{popover}</EuiFilterGroup>
  );
};
