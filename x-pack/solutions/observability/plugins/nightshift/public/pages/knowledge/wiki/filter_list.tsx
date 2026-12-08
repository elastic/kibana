/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiButtonEmpty,
  EuiButtonGroup,
  EuiButtonIcon,
  EuiCheckbox,
  EuiFieldSearch,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiIcon,
  EuiLink,
  EuiNotificationBadge,
  EuiSpacer,
  EuiSwitch,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useEuiTheme,
  useGeneratedHtmlId,
  type IconType,
} from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import { groupFilterOptions } from '../../../components/ui/grouped_filter';
import type { Breakdown } from './facets';
import { useConfidenceColor } from './confidence_indicator';

/** Rows a section shows before "+N more". */
export const TOP_ROWS = 5;
/** Sections longer than this get their own find box when expanded. */
const SECTION_SEARCH_FROM = 10;
const STORAGE_KEY = 'nightshift.wiki.filterSections';

export interface FilterOption {
  value: string;
  label: string;
  icon?: IconType;
  iconColor?: string;
  count: number;
  /** Extra detail for the tooltip, e.g. when an investigation ran. */
  hint?: string;
  /**
   * Team and Service options are split under "Confirmed" and "Suggested" headings, like the
   * filters on the other pages, each with its badge.
   */
  group?: 'confirmed' | 'suggested';
  badge?: React.ReactNode;
}

export interface FilterSection {
  id: string;
  title: string;
  options: FilterOption[];
  selected: string[];
  onToggle: (value: string) => void;
  onClear: () => void;
  /** Several selected values: any of them or all of them. Only for keys an entry can have many of. */
  match?: { mode: 'any' | 'all'; onChange: (mode: 'any' | 'all') => void };
  /** Keep the options in the order given (High, Medium, Low) instead of sorting by count. */
  fixedOrder?: boolean;
  /**
   * With values selected, only they are the results of this field; the other values that occur in
   * the same entries move under a collapsed "Also in these entries (N)" line.
   */
  splitSelected?: boolean;
  /** Shown beside the title, even when collapsed: the confidence bar. */
  headerExtra?: React.ReactNode;
  /** Shown under the rows: e.g. "Include services without knowledge". */
  footer?: React.ReactNode;
}

/**
 * Selected first (so they are never hidden behind "+N more"), then by count, then the ones that
 * would give nothing. Shows the top rows unless the section is expanded.
 */
export const orderRows = (
  options: FilterOption[],
  selected: string[],
  expanded: boolean,
  limit = TOP_ROWS,
  fixedOrder = false
): { rows: FilterOption[]; hidden: number } => {
  const groupRank = (option: FilterOption) => (option.group === 'suggested' ? 1 : 0);
  const ordered = [...options].sort(
    (a, b) =>
      Number(selected.includes(b.value)) - Number(selected.includes(a.value)) ||
      Number(b.count > 0) - Number(a.count > 0) ||
      groupRank(a) - groupRank(b) ||
      (fixedOrder ? 0 : b.count - a.count || a.label.localeCompare(b.label))
  );
  if (expanded) {
    return { rows: ordered, hidden: 0 };
  }
  const shown = Math.max(limit, selected.length);
  return { rows: ordered.slice(0, shown), hidden: Math.max(0, ordered.length - shown) };
};

/** Collapsed sections, remembered in the browser as a convenience; never required. */
export const readCollapsed = (): string[] => {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    const parsed = stored ? JSON.parse(stored) : [];
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
};

const writeCollapsed = (collapsed: string[]) => {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(collapsed));
  } catch {
    // Private windows and blocked storage just forget the layout.
  }
};

/** A thin High / Medium / Low bar. */
export const ConfidenceBar = ({
  breakdown,
  height = 6,
  testSubj,
}: {
  breakdown: Pick<Breakdown, 'high' | 'medium' | 'low'>;
  height?: number;
  testSubj?: string;
}) => {
  const { euiTheme } = useEuiTheme();
  const colors = {
    high: useConfidenceColor('high'),
    medium: useConfidenceColor('medium'),
    low: useConfidenceColor('low'),
  };
  const total = breakdown.high + breakdown.medium + breakdown.low;
  return (
    <span
      role="img"
      aria-label={i18n.translate('xpack.nightshift.knowledge.filters.confidenceBar', {
        defaultMessage: 'Confidence: {high} high, {medium} medium, {low} low',
        values: breakdown,
      })}
      data-test-subj={testSubj}
      className={css`
        display: flex;
        inline-size: 100%;
        block-size: ${height}px;
        border-radius: ${height / 2}px;
        overflow: hidden;
        background: ${euiTheme.colors.borderBaseSubdued};
      `}
    >
      {(['high', 'medium', 'low'] as const).map((level) =>
        breakdown[level] > 0 ? (
          <span
            key={level}
            className={css`
              inline-size: ${(breakdown[level] / Math.max(total, 1)) * 100}%;
              background: ${colors[level]};
            `}
          />
        ) : null
      )}
    </span>
  );
};

/** Labels longer than this are cut off in a 260px column, so they get a tooltip. */
const LONG_LABEL = 22;
const ellipsis = css`
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;
const labelAnchor = css`
  min-inline-size: 0;
  overflow: hidden;
`;

const Row = ({ section, option }: { section: FilterSection; option: FilterOption }) => {
  const id = useGeneratedHtmlId({ prefix: `wiki-filter-${section.id}` });
  const checked = section.selected.includes(option.value);
  return (
    <EuiFlexGroup
      gutterSize="s"
      alignItems="center"
      responsive={false}
      data-test-subj={`nightshiftKnowledgeFilterRow-${section.id}-${option.value}`}
      data-count={option.count}
      className={css`
        min-block-size: 28px;
        opacity: ${option.count === 0 && !checked ? 0.5 : 1};
      `}
    >
      <EuiFlexItem
        className={css`
          min-width: 0;
          .euiCheckbox,
          .euiCheckbox__label {
            min-inline-size: 0;
            max-inline-size: 100%;
          }
          .euiCheckbox__label {
            overflow: hidden;
          }
        `}
      >
        <EuiCheckbox
          id={id}
          checked={checked}
          onChange={() => section.onToggle(option.value)}
          label={
            <span
              className={css`
                display: inline-flex;
                align-items: center;
                gap: 6px;
                max-inline-size: 100%;
              `}
            >
              {option.icon ? (
                <EuiIcon type={option.icon} color={option.iconColor} size="s" aria-hidden />
              ) : null}
              {option.label.length > LONG_LABEL || option.hint ? (
                <EuiToolTip
                  content={option.hint ? `${option.label} · ${option.hint}` : option.label}
                  position="right"
                  anchorClassName={labelAnchor}
                >
                  <span className={ellipsis}>{option.label}</span>
                </EuiToolTip>
              ) : (
                <span className={ellipsis}>{option.label}</span>
              )}
            </span>
          }
        />
      </EuiFlexItem>
      {option.badge ? <EuiFlexItem grow={false}>{option.badge}</EuiFlexItem> : null}
      <EuiFlexItem grow={false}>
        <span
          title={
            checked
              ? i18n.translate('xpack.nightshift.knowledge.filters.countSelected', {
                  defaultMessage: '{count} of the current results',
                  values: { count: option.count },
                })
              : i18n.translate('xpack.nightshift.knowledge.filters.countOption', {
                  defaultMessage:
                    '{count} of the current results. Ticking it adds to what is shown unless the section matches all',
                  values: { count: option.count },
                })
          }
          data-test-subj={`nightshiftKnowledgeFilterCount-${section.id}-${option.value}`}
        >
          <EuiNotificationBadge color="subdued" size="s">
            {option.count}
          </EuiNotificationBadge>
        </span>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

const Section = ({
  section,
  find,
  isCollapsed,
  onToggleCollapsed,
}: {
  section: FilterSection;
  find: string;
  isCollapsed: boolean;
  onToggleCollapsed: () => void;
}) => {
  const { euiTheme } = useEuiTheme();
  const [expanded, setExpanded] = useState(false);
  const [alsoOpen, setAlsoOpen] = useState(false);
  const [sectionFind, setSectionFind] = useState('');
  const needle = (find || sectionFind).trim().toLowerCase();
  const options = needle
    ? section.options.filter((option) => option.label.toLowerCase().includes(needle))
    : section.options;
  // A find shows every match; otherwise the top rows until "+N more".
  const { rows, hidden } = orderRows(
    options,
    section.selected,
    expanded || needle.length > 0,
    TOP_ROWS,
    section.fixedOrder
  );
  const open = !isCollapsed || find.length > 0;
  const split = section.splitSelected && section.selected.length > 0 && needle.length === 0;
  const chosen = split ? options.filter((option) => section.selected.includes(option.value)) : [];
  const also = split ? options.filter((option) => !section.selected.includes(option.value)) : [];
  const alsoCount = also.filter((option) => option.count > 0).length;
  const headings = new Map(groupFilterOptions([]).map(({ group, label }) => [group, label]));
  /** The rows, under "Confirmed" and "Suggested" headings when the options carry a group. */
  const renderRows = (list: FilterOption[]) => {
    if (!list.some((option) => option.group)) {
      return list.map((option) => <Row key={option.value} section={section} option={option} />);
    }
    return (['confirmed', 'suggested'] as const).flatMap((group) => {
      const inGroup = list.filter((option) => (option.group ?? 'confirmed') === group);
      return inGroup.length === 0
        ? []
        : [
            <EuiText
              key={`heading-${group}`}
              size="xs"
              color="subdued"
              className={css`
                margin-block: 4px 2px;
              `}
              data-test-subj={`nightshiftKnowledgeFilterGroup-${section.id}-${group}`}
            >
              <strong>{headings.get(group)}</strong>
            </EuiText>,
            ...inGroup.map((option) => (
              <Row key={option.value} section={section} option={option} />
            )),
          ];
    });
  };

  return (
    <div data-test-subj={`nightshiftKnowledgeFilterSection-${section.id}`}>
      <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiButtonIcon
            iconType={open ? 'chevronSingleDown' : 'chevronSingleRight'}
            size="xs"
            color="text"
            aria-expanded={open}
            aria-label={i18n.translate('xpack.nightshift.knowledge.filters.toggleSection', {
              defaultMessage: 'Show or hide {section}',
              values: { section: section.title },
            })}
            onClick={onToggleCollapsed}
            data-test-subj={`nightshiftKnowledgeFilterToggle-${section.id}`}
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiTitle size="xxxs">
            <h4>{section.title}</h4>
          </EuiTitle>
        </EuiFlexItem>
        {section.selected.length > 0 ? (
          <EuiFlexItem grow={false}>
            <EuiNotificationBadge size="s">{section.selected.length}</EuiNotificationBadge>
          </EuiFlexItem>
        ) : null}
        <EuiFlexItem
          className={css`
            min-width: 0;
          `}
        >
          {section.headerExtra}
        </EuiFlexItem>
        {section.match && section.selected.length > 1 ? (
          <EuiFlexItem grow={false}>
            <EuiButtonGroup
              buttonSize="compressed"
              isIconOnly={false}
              legend={i18n.translate('xpack.nightshift.knowledge.filters.match', {
                defaultMessage: 'Match',
              })}
              options={[
                {
                  id: 'any',
                  label: i18n.translate('xpack.nightshift.knowledge.filters.matchAny', {
                    defaultMessage: 'Any',
                  }),
                  'data-test-subj': `nightshiftKnowledgeMatch-${section.id}-any`,
                },
                {
                  id: 'all',
                  label: i18n.translate('xpack.nightshift.knowledge.filters.matchAll', {
                    defaultMessage: 'All',
                  }),
                  'data-test-subj': `nightshiftKnowledgeMatch-${section.id}-all`,
                },
              ]}
              idSelected={section.match.mode}
              onChange={(id) => section.match?.onChange(id as 'any' | 'all')}
            />
          </EuiFlexItem>
        ) : null}
        {section.selected.length > 0 ? (
          <EuiFlexItem grow={false}>
            <EuiLink
              onClick={section.onClear}
              className={css`
                font-size: ${euiTheme.font.scale.xs * euiTheme.base}px;
              `}
              data-test-subj={`nightshiftKnowledgeFilterClear-${section.id}`}
            >
              {i18n.translate('xpack.nightshift.knowledge.filters.clearSection', {
                defaultMessage: 'Clear',
              })}
            </EuiLink>
          </EuiFlexItem>
        ) : null}
      </EuiFlexGroup>
      {open ? (
        <div
          className={css`
            padding-inline-start: ${euiTheme.size.l};
            margin-block-start: ${euiTheme.size.xs};
          `}
        >
          {expanded && !find && section.options.length > SECTION_SEARCH_FROM ? (
            <>
              <EuiFieldSearch
                compressed
                fullWidth
                value={sectionFind}
                onChange={(event) => setSectionFind(event.target.value)}
                placeholder={i18n.translate('xpack.nightshift.knowledge.filters.findIn', {
                  defaultMessage: 'Find a {section}',
                  values: { section: section.title.toLowerCase() },
                })}
                aria-label={i18n.translate('xpack.nightshift.knowledge.filters.findIn', {
                  defaultMessage: 'Find a {section}',
                  values: { section: section.title.toLowerCase() },
                })}
              />
              <EuiSpacer size="xs" />
            </>
          ) : null}
          <div
            className={css`
              max-block-size: ${expanded ? '280px' : 'none'};
              overflow-y: auto;
            `}
          >
            {split ? renderRows(orderRows(chosen, section.selected, true).rows) : renderRows(rows)}
          </div>
          {split && also.length > 0 ? (
            <>
              <EuiButtonEmpty
                size="xs"
                flush="left"
                iconType={alsoOpen ? 'chevronSingleDown' : 'chevronSingleRight'}
                aria-expanded={alsoOpen}
                onClick={() => setAlsoOpen((value) => !value)}
                data-test-subj={`nightshiftKnowledgeFilterAlso-${section.id}`}
              >
                {i18n.translate('xpack.nightshift.knowledge.filters.alsoIn', {
                  defaultMessage: 'Also in these entries ({count})',
                  values: { count: alsoCount },
                })}
              </EuiButtonEmpty>
              {alsoOpen ? (
                <div
                  data-test-subj={`nightshiftKnowledgeFilterAlsoList-${section.id}`}
                  className={css`
                    max-block-size: 280px;
                    overflow-y: auto;
                  `}
                >
                  {renderRows(orderRows(also, [], true, TOP_ROWS, section.fixedOrder).rows)}
                </div>
              ) : null}
            </>
          ) : null}
          {!split && (hidden > 0 || (expanded && !needle)) ? (
            <EuiButtonEmpty
              size="xs"
              flush="left"
              onClick={() => {
                setExpanded((value) => !value);
                setSectionFind('');
              }}
              data-test-subj={`nightshiftKnowledgeFilterMore-${section.id}`}
            >
              {expanded
                ? i18n.translate('xpack.nightshift.knowledge.filters.fewer', {
                    defaultMessage: 'Show fewer',
                  })
                : i18n.translate('xpack.nightshift.knowledge.filters.more', {
                    defaultMessage: '+{count} more',
                    values: { count: hidden },
                  })}
            </EuiButtonEmpty>
          ) : null}
          {section.footer}
        </div>
      ) : null}
    </div>
  );
};

/** The filters, one section per dimension, like the Detections page entity list. */
export const FilterList = ({
  sections,
  onClearAll,
  headerAction,
  summary,
}: {
  sections: FilterSection[];
  onClearAll: () => void;
  /** How many entries match all the filters, out of how many there are. */
  summary?: { matching: number; total: number };
  /** Sits at the right of the header, e.g. the collapse button. */
  headerAction?: React.ReactNode;
}) => {
  const [find, setFind] = useState('');
  const [collapsed, setCollapsed] = useState<string[]>(readCollapsed);
  const active = sections.reduce((total, section) => total + section.selected.length, 0);
  const needle = find.trim().toLowerCase();
  // While finding, only sections with a match are shown, and they open.
  const shown = needle
    ? sections.filter((section) =>
        section.options.some((option) => option.label.toLowerCase().includes(needle))
      )
    : sections;

  const toggleCollapsed = (id: string) => {
    const next = collapsed.includes(id)
      ? collapsed.filter((item) => item !== id)
      : [...collapsed, id];
    setCollapsed(next);
    writeCollapsed(next);
  };

  return (
    <div
      data-test-subj="nightshiftKnowledgeFilterList"
      className={css`
        display: flex;
        flex-direction: column;
        block-size: 100%;
        min-block-size: 0;
      `}
    >
      <EuiFlexGroup
        gutterSize="xs"
        alignItems="center"
        responsive={false}
        className={css`
          flex: none;
        `}
      >
        <EuiFlexItem grow={false}>
          <EuiTitle size="xxs">
            <h3>
              {i18n.translate('xpack.nightshift.knowledge.filters.title', {
                defaultMessage: 'Filters',
              })}
            </h3>
          </EuiTitle>
        </EuiFlexItem>
        {active > 0 ? (
          <EuiFlexItem grow={false}>
            <EuiNotificationBadge data-test-subj="nightshiftKnowledgeFilterActive">
              {active}
            </EuiNotificationBadge>
          </EuiFlexItem>
        ) : null}
        <EuiFlexItem />
        {active > 0 ? (
          <EuiFlexItem grow={false}>
            <EuiLink onClick={onClearAll} data-test-subj="nightshiftKnowledgeFilterClearAll">
              {i18n.translate('xpack.nightshift.knowledge.filters.clearAll', {
                defaultMessage: 'Clear',
              })}
            </EuiLink>
          </EuiFlexItem>
        ) : null}
        {headerAction ? <EuiFlexItem grow={false}>{headerAction}</EuiFlexItem> : null}
      </EuiFlexGroup>
      {summary ? (
        <EuiText
          size="xs"
          color="subdued"
          className={css`
            flex: none;
          `}
          data-test-subj="nightshiftKnowledgeFilterSummary"
        >
          {i18n.translate('xpack.nightshift.knowledge.filters.summary', {
            defaultMessage: '{matching} of {total} entries match',
            values: {
              matching: summary.matching.toLocaleString(),
              total: summary.total.toLocaleString(),
            },
          })}
        </EuiText>
      ) : null}
      <EuiSpacer size="s" />
      <div
        className={css`
          flex: none;
        `}
      >
        <EuiFieldSearch
          compressed
          fullWidth
          value={find}
          onChange={(event) => setFind(event.target.value)}
          placeholder={i18n.translate('xpack.nightshift.knowledge.filters.find', {
            defaultMessage: 'Find a filter',
          })}
          aria-label={i18n.translate('xpack.nightshift.knowledge.filters.find', {
            defaultMessage: 'Find a filter',
          })}
          data-test-subj="nightshiftKnowledgeFilterFind"
        />
      </div>
      <div
        data-test-subj="nightshiftKnowledgeFilterScroll"
        className={css`
          flex: 1 1 0;
          min-block-size: 0;
          overflow-y: auto;
          margin-block-start: 4px;
          padding-block-end: 8px;
          padding-inline-end: 4px;
        `}
      >
        {shown.map((section) => (
          <React.Fragment key={section.id}>
            <EuiHorizontalRule margin="s" />
            <Section
              section={section}
              find={needle}
              isCollapsed={collapsed.includes(section.id)}
              onToggleCollapsed={() => toggleCollapsed(section.id)}
            />
          </React.Fragment>
        ))}
        {needle && shown.length === 0 ? (
          <>
            <EuiSpacer size="s" />
            <EuiText size="s" color="subdued">
              {i18n.translate('xpack.nightshift.knowledge.filters.noMatch', {
                defaultMessage: 'No filter matches',
              })}
            </EuiText>
          </>
        ) : null}
      </div>
    </div>
  );
};

/** For the Service section: show services that are only ownership records. */
export const ShowEmptySwitch = ({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
}) => (
  <EuiSwitch
    compressed
    label={i18n.translate('xpack.nightshift.knowledge.filters.showEmpty', {
      defaultMessage: 'Include services without knowledge',
    })}
    checked={checked}
    onChange={(event) => onChange(event.target.checked)}
    data-test-subj="nightshiftKnowledgeShowEmpty"
    className={css`
      margin-block-start: 4px;
    `}
  />
);
