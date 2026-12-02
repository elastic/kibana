/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState, type RefObject } from 'react';
import { css } from '@emotion/react';
import type { IconType } from '@elastic/eui';
import {
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiFieldSearch,
  EuiFlexGroup,
  EuiFlexItem,
  EuiText,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { getEbtProps } from '@kbn/ebt-click';
import type { SessionActivityCounts } from '../../../../common/sessions';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, SESSIONS_EBT_ELEMENTS } from '../../../ebt_constants';
import { useDebouncedText } from '../../../hooks/use_debounced_text';
import { ACTIVITY_KINDS, type ActivityFilters, type ActivityKind } from '../utils/visit_activity';

const TOP_LABEL = i18n.translate('xpack.digitalExperience.sessionDetail.toolbar.top', {
  defaultMessage: 'Jump to the top of the page',
});
const END_LABEL = i18n.translate('xpack.digitalExperience.sessionDetail.toolbar.end', {
  defaultMessage: 'Jump to the end of the page',
});

const PREVIOUS_ISSUE_LABEL = i18n.translate(
  'xpack.digitalExperience.sessionDetail.toolbar.previousIssue',
  { defaultMessage: 'Previous visit with an issue' }
);
const NEXT_ISSUE_LABEL = i18n.translate('xpack.digitalExperience.sessionDetail.toolbar.nextIssue', {
  defaultMessage: 'Next visit with an issue',
});

const KIND_LABELS: Record<ActivityKind, string> = {
  request: i18n.translate('xpack.digitalExperience.sessionDetail.filters.requests', {
    defaultMessage: 'Requests',
  }),
  click: i18n.translate('xpack.digitalExperience.sessionDetail.filters.clicks', {
    defaultMessage: 'Clicks',
  }),
  error: i18n.translate('xpack.digitalExperience.sessionDetail.filters.errors', {
    defaultMessage: 'Errors',
  }),
  frustration: i18n.translate('xpack.digitalExperience.sessionDetail.filters.frustration', {
    defaultMessage: 'Frustration',
  }),
  web_vital: i18n.translate('xpack.digitalExperience.sessionDetail.filters.webVitals', {
    defaultMessage: 'Web vitals',
  }),
};

const KIND_ICONS: Record<ActivityKind, IconType> = {
  request: 'globe',
  click: 'clickLeft',
  error: 'error',
  frustration: 'faceSad',
  web_vital: 'visGauge',
};

/** The height the toolbar takes, which a visit scrolled to clears. */
export const JOURNEY_TOOLBAR_HEIGHT_PX = 44;

/** What sticks above the toolbar, the page's header and the timeline, as the journey publishes its height. */
export const HEADER_HEIGHT_VAR = '--dx-journey-header-height';

/** The toolbar's measured height, as the journey publishes it: it is taller where it has to wrap. */
export const TOOLBAR_HEIGHT_VAR = '--dx-journey-toolbar-height';

/** The headers of the layout, which what sticks to the top of the page sits under. */
export const LAYOUT_HEADERS =
  'var(--euiFixedHeadersOffset, 0px) + var(--kbn-application--sticky-headers-offset, 0px)';

/**
 * Where the toolbar sticks: under the headers of the layout, the page's header and the timeline,
 * which the journey publishes the height of, together, under `HEADER_HEIGHT_VAR`.
 */
export const STICKY_TOP = `${LAYOUT_HEADERS} + var(${HEADER_HEIGHT_VAR}, 0px)`;

const SEARCH_WIDTH_PX = 150;

/**
 * A button with no text, whose name shows as a tooltip and is read as its label. It is `onPress`,
 * not `onClick`, for what it is called with, as the button inside it is the one that is clicked.
 */
function IconAction({
  label,
  iconType,
  onPress,
  ebtAction,
  'data-test-subj': dataTestSubj,
}: {
  label: string;
  iconType: IconType;
  onPress: () => void;
  ebtAction: string;
  'data-test-subj': string;
}) {
  return (
    <EuiToolTip content={label} disableScreenReaderOutput>
      <EuiButtonIcon
        iconType={iconType}
        aria-label={label}
        onClick={onPress}
        data-test-subj={dataTestSubj}
        {...getEbtProps({ action: ebtAction, element: SESSIONS_EBT_ELEMENTS.JOURNEY_TOOLBAR })}
      />
    </EuiToolTip>
  );
}

/**
 * What the journey shows and opens, in one row that sticks under the timeline: which kinds of
 * activity it lists, a search of the whole session, and opening and closing its page visits.
 * Buttons are icons, with their names as tooltips, and the search opens from an icon, so that it
 * all fits one row. Where to go, the issues and the ends of the page, is `JourneyNavigation`, on
 * the timeline.
 */
export function JourneyToolbar({
  filters,
  counts,
  onFiltersChange,
  isSearching,
  visitCount,
  matchCount,
  expandedCount,
  issueCount,
  currentIssue,
  onExpandAll,
  onCollapseAll,
  onExpandIssues,
  onStepIssue,
  onJump,
  containerRef,
}: {
  filters: ActivityFilters;
  /** How many of each kind of activity the session has. */
  counts: SessionActivityCounts;
  onFiltersChange: (filters: ActivityFilters) => void;
  /** True while the session is searched. */
  isSearching: boolean;
  visitCount: number;
  /** How many visits match the search, or null without one. */
  matchCount: number | null;
  expandedCount: number;
  /** How many of the visits shown had an issue. */
  issueCount: number;
  /** The position of the issue the user stepped to, among `issueCount`, or null before the first step. */
  currentIssue: number | null;
  onExpandAll: () => void;
  onCollapseAll: () => void;
  onExpandIssues: () => void;
  onStepIssue: (direction: 1 | -1) => void;
  onJump: (edge: 'top' | 'end') => void;
  /** The element the page measures, as the height visits scroll under. */
  containerRef: RefObject<HTMLDivElement>;
}) {
  const { euiTheme } = useEuiTheme();
  // Each page's waterfall is rebuilt for a new search, so it runs once the user pauses typing.
  const [search, setSearch] = useDebouncedText(filters.search, (text) =>
    onFiltersChange({ ...filters, search: text })
  );
  const [searchOpened, setSearchOpened] = useState(false);
  const showSearch = searchOpened || search !== '';

  const toggle = (kind: ActivityKind) => {
    const kinds = new Set(filters.kinds);
    if (kinds.has(kind)) {
      kinds.delete(kind);
    } else {
      kinds.add(kind);
    }
    onFiltersChange({ ...filters, kinds });
  };

  const searchLabel = i18n.translate('xpack.digitalExperience.sessionDetail.filters.searchLabel', {
    defaultMessage: 'Search URLs, selectors and error messages',
  });

  return (
    <div
      ref={containerRef}
      data-test-subj="digitalExperienceJourneyToolbar"
      css={css({
        position: 'sticky',
        top: `calc(${STICKY_TOP})`,
        // Above the cards it scrolls over, and under the page header (`levels.mask`) and menus.
        zIndex: euiTheme.levels.header,
        minHeight: JOURNEY_TOOLBAR_HEIGHT_PX,
        padding: `${euiTheme.size.xs} 0`,
        background: euiTheme.colors.backgroundBasePlain,
        borderBottom: euiTheme.border.thin,
        // The row sits in the middle of the height the visits clear, not at its top.
        display: 'flex',
        alignItems: 'center',
      })}
    >
      <EuiFlexGroup
        gutterSize="xs"
        alignItems="center"
        wrap
        responsive={false}
        css={css({ flexGrow: 1 })}
      >
        {ACTIVITY_KINDS.map((kind) => {
          const selected = filters.kinds.has(kind);
          const label = `${KIND_LABELS[kind]}: ${counts[kind]}`;
          return (
            <EuiFlexItem grow={false} key={kind}>
              <EuiToolTip content={label} disableScreenReaderOutput>
                <EuiButtonEmpty
                  size="s"
                  iconType={KIND_ICONS[kind]}
                  color={selected ? 'primary' : 'text'}
                  isSelected={selected}
                  aria-pressed={selected}
                  aria-label={label}
                  onClick={() => toggle(kind)}
                  data-test-subj={`digitalExperienceActivityFilter-${kind}`}
                  {...getEbtProps({
                    action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
                    element: SESSIONS_EBT_ELEMENTS.ACTIVITY_KIND_FILTER,
                  })}
                >
                  {counts[kind]}
                </EuiButtonEmpty>
              </EuiToolTip>
            </EuiFlexItem>
          );
        })}
        <EuiFlexItem grow={false}>
          {showSearch ? (
            <EuiFieldSearch
              compressed
              autoFocus={searchOpened && search === ''}
              isLoading={isSearching}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              onBlur={() => setSearchOpened(false)}
              placeholder={i18n.translate(
                'xpack.digitalExperience.sessionDetail.filters.searchPlaceholder',
                { defaultMessage: '/api/cart, button.buy or TypeError' }
              )}
              aria-label={searchLabel}
              // The count moves into the field while it is open, so that the row has room for it.
              append={
                <EuiText
                  size="xs"
                  color={matchCount === null ? 'subdued' : 'default'}
                  css={css({ whiteSpace: 'nowrap' })}
                  data-test-subj="digitalExperienceExpandedCount"
                >
                  {matchCount === null ? expandedCount : matchCount} / {visitCount}
                </EuiText>
              }
              css={css({ width: SEARCH_WIDTH_PX })}
              data-test-subj="digitalExperienceActivitySearch"
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
                element: SESSIONS_EBT_ELEMENTS.ACTIVITY_SEARCH,
              })}
            />
          ) : (
            <EuiToolTip content={searchLabel} disableScreenReaderOutput>
              <EuiButtonIcon
                iconType="magnify"
                aria-label={searchLabel}
                onClick={() => setSearchOpened(true)}
                data-test-subj="digitalExperienceActivitySearchToggle"
                {...getEbtProps({
                  action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
                  element: SESSIONS_EBT_ELEMENTS.ACTIVITY_SEARCH,
                })}
              />
            </EuiToolTip>
          )}
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <span
            aria-hidden={true}
            css={css({
              display: 'block',
              width: 1,
              height: euiTheme.size.l,
              margin: `0 ${euiTheme.size.xs}`,
              background: euiTheme.border.color,
            })}
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <IconAction
            label={i18n.translate('xpack.digitalExperience.sessionDetail.toolbar.collapseAll', {
              defaultMessage: 'Collapse all',
            })}
            iconType="minimize"
            onPress={onCollapseAll}
            ebtAction={DIGITAL_EXPERIENCE_EBT_ACTIONS.COLLAPSE_ALL_VISITS}
            data-test-subj="digitalExperienceCollapseAllVisits"
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <IconAction
            label={i18n.translate('xpack.digitalExperience.sessionDetail.toolbar.expandAll', {
              defaultMessage: 'Expand all',
            })}
            iconType="maximize"
            onPress={onExpandAll}
            ebtAction={DIGITAL_EXPERIENCE_EBT_ACTIONS.EXPAND_ALL_VISITS}
            data-test-subj="digitalExperienceExpandAllVisits"
          />
        </EuiFlexItem>
        {issueCount > 0 && (
          <EuiFlexItem grow={false}>
            <IconAction
              label={i18n.translate('xpack.digitalExperience.sessionDetail.toolbar.expandIssues', {
                defaultMessage: 'Expand visits with issues',
              })}
              iconType="warning"
              onPress={onExpandIssues}
              ebtAction={DIGITAL_EXPERIENCE_EBT_ACTIONS.EXPAND_ISSUE_VISITS}
              data-test-subj="digitalExperienceExpandIssueVisits"
            />
          </EuiFlexItem>
        )}
        {!showSearch && (
          <EuiFlexItem grow={false}>
            <EuiText
              size="xs"
              color={matchCount === null ? 'subdued' : 'default'}
              css={css({ whiteSpace: 'nowrap', padding: `0 ${euiTheme.size.xs}` })}
              data-test-subj="digitalExperienceExpandedCount"
            >
              {matchCount === null
                ? i18n.translate('xpack.digitalExperience.sessionDetail.toolbar.expandedCount', {
                    defaultMessage: '{expanded} of {total} expanded',
                    values: { expanded: expandedCount, total: visitCount },
                  })
                : i18n.translate('xpack.digitalExperience.sessionDetail.toolbar.matchCount', {
                    defaultMessage: '{matches} of {total} visits match',
                    values: { matches: matchCount, total: visitCount },
                  })}
            </EuiText>
          </EuiFlexItem>
        )}
        <EuiFlexItem grow={false} css={css({ marginLeft: 'auto' })}>
          <JourneyNavigation
            issueCount={issueCount}
            currentIssue={currentIssue}
            onStepIssue={onStepIssue}
            onJump={onJump}
          />
        </EuiFlexItem>
      </EuiFlexGroup>
    </div>
  );
}

/**
 * Where to go in the journey, beside the timeline it is read from: step through the visits with
 * issues, or jump to the top or the end of the page. Its width does not change as it steps.
 */
export function JourneyNavigation({
  issueCount,
  currentIssue,
  onStepIssue,
  onJump,
}: {
  /** How many of the visits shown had an issue. */
  issueCount: number;
  /** The position of the issue the user stepped to, among `issueCount`, or null before the first step. */
  currentIssue: number | null;
  onStepIssue: (direction: 1 | -1) => void;
  onJump: (edge: 'top' | 'end') => void;
}) {
  const { euiTheme } = useEuiTheme();
  const position = i18n.translate('xpack.digitalExperience.sessionDetail.toolbar.issuePosition', {
    defaultMessage: 'Issue {position} of {total}',
    values: { position: currentIssue === null ? '–' : currentIssue + 1, total: issueCount },
  });

  return (
    <EuiFlexGroup
      gutterSize="none"
      alignItems="center"
      responsive={false}
      css={css({ height: 28, marginLeft: euiTheme.size.xs })}
      data-test-subj="digitalExperienceJourneyNavigation"
    >
      {issueCount > 0 && (
        <>
          <EuiFlexItem grow={false}>
            <EuiToolTip content={PREVIOUS_ISSUE_LABEL} disableScreenReaderOutput>
              <EuiButtonIcon
                size="xs"
                iconType="chevronSingleUp"
                aria-label={PREVIOUS_ISSUE_LABEL}
                onClick={() => onStepIssue(-1)}
                data-test-subj="digitalExperiencePreviousIssue"
                {...getEbtProps({
                  action: DIGITAL_EXPERIENCE_EBT_ACTIONS.STEP_ISSUE_VISIT,
                  element: SESSIONS_EBT_ELEMENTS.JOURNEY_TOOLBAR,
                })}
              />
            </EuiToolTip>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiText
              size="xs"
              textAlign="center"
              aria-label={position}
              css={css({
                minWidth: `${String(issueCount).length * 2 + 3}ch`,
                whiteSpace: 'nowrap',
              })}
              data-test-subj="digitalExperienceIssuePosition"
            >
              {currentIssue === null ? '–' : currentIssue + 1} / {issueCount}
            </EuiText>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiToolTip content={NEXT_ISSUE_LABEL} disableScreenReaderOutput>
              <EuiButtonIcon
                size="xs"
                iconType="chevronSingleDown"
                aria-label={NEXT_ISSUE_LABEL}
                onClick={() => onStepIssue(1)}
                data-test-subj="digitalExperienceNextIssue"
                {...getEbtProps({
                  action: DIGITAL_EXPERIENCE_EBT_ACTIONS.STEP_ISSUE_VISIT,
                  element: SESSIONS_EBT_ELEMENTS.JOURNEY_TOOLBAR,
                })}
              />
            </EuiToolTip>
          </EuiFlexItem>
        </>
      )}
      <EuiFlexItem grow={false}>
        <EuiToolTip content={TOP_LABEL} disableScreenReaderOutput>
          <EuiButtonIcon
            size="xs"
            iconType="sortUp"
            aria-label={TOP_LABEL}
            onClick={() => onJump('top')}
            data-test-subj="digitalExperienceJumpToTop"
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.JUMP_IN_JOURNEY,
              element: SESSIONS_EBT_ELEMENTS.JOURNEY_TOOLBAR,
            })}
          />
        </EuiToolTip>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiToolTip content={END_LABEL} disableScreenReaderOutput>
          <EuiButtonIcon
            size="xs"
            iconType="sortDown"
            aria-label={END_LABEL}
            onClick={() => onJump('end')}
            data-test-subj="digitalExperienceJumpToEnd"
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.JUMP_IN_JOURNEY,
              element: SESSIONS_EBT_ELEMENTS.JOURNEY_TOOLBAR,
            })}
          />
        </EuiToolTip>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
}
