/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useMemo, useState } from 'react';
import type { PropsWithChildren } from 'react';
import { css } from '@emotion/react';
import { APP_HEADER_TEST_SUBJECTS } from '@kbn/app-header';
import { i18n } from '@kbn/i18n';
import { KbnWarningCallout } from '@kbn/ui-callout';
import {
  EuiAccordion,
  EuiBadge,
  EuiButton,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiCheckbox,
  EuiFieldSearch,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHealth,
  EuiHorizontalRule,
  EuiNotificationBadge,
  EuiPageSidebar,
  EuiPanel,
  EuiPopover,
  EuiPopoverTitle,
  EuiResizableContainer,
  EuiSelectable,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useEuiTheme,
  useGeneratedHtmlId,
  useIsWithinBreakpoints,
  useResizeObserver,
} from '@elastic/eui';
import * as translations from '../../../../common/translations';
import { useRuleManagementFilters } from '../../../../rule_management/logic/use_rule_management_filters';
import { useRulesTableContext } from '../rules_table/rules_table_context';
import { caseInsensitiveSort } from '../helpers';
import { DEFAULT_FILTER_OPTIONS } from '../rules_table/rules_table_defaults';
import { RuleSearchField } from './rule_search_field';
import type { FacetGroup, FacetOption } from './installed_rules_facet_options';
import { getInstalledRulesFacetGroups, getTagOption } from './installed_rules_facet_options';
import { useInstalledRulesFacetCounts } from './use_installed_rules_facet_counts';

const FILTERS = i18n.translate('xpack.securitySolution.rules.facets.title', {
  defaultMessage: 'Filters',
});
const FIND_FILTERS = i18n.translate('xpack.securitySolution.rules.facets.findFilters', {
  defaultMessage: 'Find filters',
});
const HIDE_FILTERS = i18n.translate('xpack.securitySolution.rules.facets.hideFilters', {
  defaultMessage: 'Hide filters',
});
const TAG_PREVIEW_SIZE = 5;
const TAG_CATEGORY_SEPARATOR = ': ';
const OTHER_TAGS = i18n.translate('xpack.securitySolution.rules.facets.otherTags', {
  defaultMessage: 'Other tags',
});
const NO_TAG_MATCHES = i18n.translate('xpack.securitySolution.rules.facets.noTagMatches', {
  defaultMessage: 'No tags match your search.',
});

const matchesFilterSearch = (value: string, term: string) =>
  value.toLocaleLowerCase().includes(term);

const getFilterChipLabel = (field: string, value: string) =>
  i18n.translate('xpack.securitySolution.rules.facets.filterChipLabel', {
    defaultMessage: '{field}: {value}',
    values: { field, value },
  });

const TAG_CHIP_FIELD = i18n.translate('xpack.securitySolution.rules.facets.tagChipField', {
  defaultMessage: 'Tag',
});

interface FacetChoicesProps {
  options: FacetOption[];
  counts?: Record<string, number>;
  isTagFacet?: boolean;
}

const FacetChoices = ({ options, counts, isTagFacet }: FacetChoicesProps) => {
  const optionsId = useGeneratedHtmlId();
  const { euiTheme } = useEuiTheme();
  return (
    <div
      css={css`
        display: flex;
        flex-direction: column;
        gap: ${euiTheme.size.xs};
      `}
    >
      {options.map(({ label, value, isSelected, color, toggle }) => {
        // Tag aggregations return only the top buckets. A missing tag count is unknown.
        const count = counts?.[value] ?? (counts && !isTagFacet ? 0 : undefined);
        return (
          <EuiCheckbox
            key={value}
            id={`${optionsId}-${encodeURIComponent(value)}`}
            checked={isSelected}
            labelProps={{ css: { flex: 1, minWidth: 0 } }}
            onChange={toggle}
            label={
              <span
                css={css`
                  display: flex;
                  align-items: center;
                  justify-content: space-between;
                  gap: ${euiTheme.size.s};
                `}
              >
                <span
                  css={css`
                    overflow-wrap: anywhere;
                  `}
                >
                  {color ? (
                    <EuiHealth color={color} textSize="inherit">
                      {label}
                    </EuiHealth>
                  ) : (
                    label
                  )}
                </span>
                {count !== undefined && (
                  <EuiNotificationBadge size="s" color="subdued">
                    {count.toLocaleString()}
                  </EuiNotificationBadge>
                )}
              </span>
            }
          />
        );
      })}
    </div>
  );
};

interface FacetSectionProps extends PropsWithChildren {
  label: string;
  initiallyOpen?: boolean;
  searching?: boolean;
  selectedCount?: number;
}

const FacetSection = ({
  label,
  initiallyOpen,
  searching,
  selectedCount,
  children,
}: FacetSectionProps) => {
  const id = useGeneratedHtmlId();
  const [expanded, setExpanded] = useState(Boolean(initiallyOpen || selectedCount));
  const isOpen = searching || expanded;
  return (
    <EuiAccordion
      id={id}
      buttonContent={
        <EuiText size="s">
          <strong>{label}</strong>
        </EuiText>
      }
      extraAction={
        selectedCount ? (
          <EuiNotificationBadge color="accent">{selectedCount}</EuiNotificationBadge>
        ) : undefined
      }
      forceState={isOpen ? 'open' : 'closed'}
      onToggle={searching ? undefined : setExpanded}
    >
      {isOpen && (
        <>
          <EuiSpacer size="xs" />
          {children}
        </>
      )}
    </EuiAccordion>
  );
};

interface TagValue {
  tag: string;
  label: string;
}

const groupTags = (tags: string[]) => {
  const categories = new Map<string, TagValue[]>();
  const uncategorized: TagValue[] = [];

  for (const tag of caseInsensitiveSort([...new Set(tags)])) {
    const separator = tag.indexOf(TAG_CATEGORY_SEPARATOR);
    if (separator < 1 || separator + TAG_CATEGORY_SEPARATOR.length === tag.length) {
      uncategorized.push({ tag, label: tag });
    } else {
      const category = tag.slice(0, separator);
      const values = categories.get(category) ?? [];
      values.push({ tag, label: tag.slice(separator + TAG_CATEGORY_SEPARATOR.length) });
      categories.set(category, values);
    }
  }

  return [
    ...Array.from(categories, ([label, values]) => ({ key: `category-${label}`, label, values })),
    { key: 'uncategorized', label: OTHER_TAGS, values: uncategorized },
  ];
};

interface TagCategoryProps {
  label: string;
  values: TagValue[];
  selectedTags: Set<string>;
  getOption: (tag: string) => FacetOption;
  counts?: Record<string, number>;
  searching: boolean;
}

const TagCategory = ({
  label,
  values,
  selectedTags,
  getOption,
  counts,
  searching,
}: TagCategoryProps) => {
  const [showAll, setShowAll] = useState(false);
  const popoverTitleId = useGeneratedHtmlId();
  const selected = values.filter(({ tag }) => selectedTags.has(tag));
  const visible = values.filter(
    ({ tag }, index) => index < TAG_PREVIEW_SIZE || selectedTags.has(tag)
  );

  return (
    <FacetSection label={label} searching={searching} selectedCount={selected.length}>
      <FacetChoices
        options={visible.map(({ tag, label: optionLabel }) => ({
          ...getOption(tag),
          label: optionLabel,
        }))}
        counts={counts}
        isTagFacet
      />
      {values.length > TAG_PREVIEW_SIZE && (
        <EuiPopover
          aria-labelledby={popoverTitleId}
          ownFocus
          repositionOnScroll
          isOpen={showAll}
          closePopover={() => setShowAll(false)}
          anchorPosition="rightCenter"
          button={
            <EuiButtonEmpty size="xs" flush="left" onClick={() => setShowAll(!showAll)}>
              {i18n.translate('xpack.securitySolution.rules.facets.showAllTagsInCategory', {
                defaultMessage: 'Show all ({count})',
                values: { count: values.length },
              })}
            </EuiButtonEmpty>
          }
        >
          <EuiPopoverTitle id={popoverTitleId}>{label}</EuiPopoverTitle>
          {showAll && (
            <EuiSelectable
              css={{ width: 'min(320px, 70vw)' }}
              aria-label={label}
              searchable
              searchProps={{
                compressed: true,
                placeholder: translations.SEARCH_TAGS,
                'aria-label': translations.SEARCH_TAGS,
              }}
              options={values.map(({ label: optionLabel, tag }) => ({
                key: tag,
                label: optionLabel,
                searchableLabel: tag,
                checked: selectedTags.has(tag) ? 'on' : undefined,
              }))}
              onChange={(_options, _event, changed) => {
                if (changed.key !== undefined) {
                  getOption(changed.key).toggle();
                }
              }}
              noMatchesMessage={NO_TAG_MATCHES}
            >
              {(list, search) => (
                <>
                  {search}
                  <EuiSpacer size="xs" />
                  {list}
                </>
              )}
            </EuiSelectable>
          )}
        </EuiPopover>
      )}
    </FacetSection>
  );
};

interface TagFacetProps {
  availableTags: string[];
  counts?: Record<string, number>;
  filterTerm?: string;
}

const TagFacet = ({ availableTags, counts, filterTerm }: TagFacetProps) => {
  const {
    state: {
      filterOptions: { tags },
    },
    actions: { setFilterOptions },
  } = useRulesTableContext();
  const [query, setQuery] = useState('');
  // The catalog keeps categories and rows in a consistent order as counts refresh.
  const groups = useMemo(() => groupTags([...availableTags, ...tags]), [availableTags, tags]);
  const term = filterTerm ?? query.trim().toLocaleLowerCase();
  const selectedTags = new Set(tags);
  const matchingGroups = groups.flatMap((group) => {
    const values = matchesFilterSearch(group.label, term)
      ? group.values
      : group.values.filter(({ tag }) => matchesFilterSearch(tag, term));

    return values.length ? [{ ...group, values }] : [];
  });

  return (
    <FacetSection
      label={translations.TAGS}
      searching={filterTerm !== undefined}
      selectedCount={tags.length}
    >
      {filterTerm === undefined && (
        <>
          <EuiFieldSearch
            compressed
            fullWidth
            incremental
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={translations.SEARCH_TAGS}
            aria-label={translations.SEARCH_TAGS}
            data-test-subj="installedRulesTagSearch"
          />
          <EuiSpacer size="s" />
        </>
      )}
      <EuiFlexGroup direction="column" gutterSize="xs" responsive={false}>
        {matchingGroups.map(({ key, label, values }) => (
          <TagCategory
            key={key}
            label={label}
            values={values}
            selectedTags={selectedTags}
            getOption={(tag) => getTagOption(tag, tags, setFilterOptions)}
            counts={counts}
            searching={Boolean(term)}
          />
        ))}
      </EuiFlexGroup>
      {matchingGroups.length === 0 && (
        <EuiText size="xs" color="subdued">
          {term ? NO_TAG_MATCHES : translations.NO_TAGS_AVAILABLE}
        </EuiText>
      )}
    </FacetSection>
  );
};

interface InstalledRulesFacetPanelProps {
  groups: FacetGroup[];
  hasFilters: boolean;
  maxHeight?: string;
  onClose: () => void;
}

const InstalledRulesFacetPanel = ({
  groups,
  hasFilters,
  maxHeight,
  onClose,
}: InstalledRulesFacetPanelProps) => {
  const {
    state: { filterOptions },
    actions: { setFilterOptions },
  } = useRulesTableContext();
  const { counts, hasError } = useInstalledRulesFacetCounts(filterOptions);
  const { data } = useRuleManagementFilters();
  const [filterSearch, setFilterSearch] = useState('');
  const term = filterSearch.trim().toLocaleLowerCase();
  const tags = data?.aggregated_fields.tags ?? Object.keys(counts.tags ?? {});
  const tagTerm = matchesFilterSearch(translations.TAGS, term) ? '' : term;
  const showTags =
    !tagTerm ||
    [...tags, ...filterOptions.tags].some((tag) => matchesFilterSearch(tag, tagTerm)) ||
    matchesFilterSearch(OTHER_TAGS, tagTerm);
  const visibleGroups = groups.flatMap((group) => {
    const options = matchesFilterSearch(group.label, term)
      ? group.options
      : group.options.filter(({ label }) => matchesFilterSearch(label, term));

    return options.length ? [{ ...group, options }] : [];
  });
  const isRuleState = ({ key }: FacetGroup) => key === 'enabled' || key === 'lastRunOutcome';
  const stateGroups = visibleGroups.filter(isRuleState);
  const ruleGroups = visibleGroups.filter((group) => !isRuleState(group));
  const renderGroup = ({ label, key, options }: FacetGroup) => (
    <FacetSection
      key={key}
      label={label}
      initiallyOpen={key === 'source' || key === 'severity'}
      searching={Boolean(term)}
      selectedCount={
        groups.find((group) => group.key === key)?.options.filter(({ isSelected }) => isSelected)
          .length
      }
    >
      <FacetChoices options={options} counts={counts[key]} />
    </FacetSection>
  );

  return (
    <aside aria-label={FILTERS} data-test-subj="installedRulesFacetPanel">
      <EuiPanel
        hasBorder
        hasShadow={false}
        paddingSize="m"
        css={maxHeight && { display: 'flex', flexDirection: 'column', maxBlockSize: maxHeight }}
      >
        <EuiFlexGroup
          gutterSize="xs"
          alignItems="center"
          justifyContent="spaceBetween"
          responsive={false}
        >
          <EuiFlexItem>
            <EuiTitle size="xxs">
              <h2>{FILTERS}</h2>
            </EuiTitle>
          </EuiFlexItem>
          {hasFilters && (
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                size="xs"
                flush="right"
                onClick={() =>
                  setFilterOptions({
                    ...DEFAULT_FILTER_OPTIONS,
                    filter: filterOptions.filter,
                  })
                }
              >
                {i18n.translate('xpack.securitySolution.rules.facets.clear', {
                  defaultMessage: 'Clear filters',
                })}
              </EuiButtonEmpty>
            </EuiFlexItem>
          )}
          <EuiFlexItem grow={false}>
            <EuiToolTip content={HIDE_FILTERS} disableScreenReaderOutput>
              <EuiButtonIcon
                iconType="transitionLeftOut"
                size="s"
                color="text"
                aria-label={HIDE_FILTERS}
                aria-expanded
                onClick={onClose}
                data-test-subj="installedRulesFiltersToggle"
              />
            </EuiToolTip>
          </EuiFlexItem>
        </EuiFlexGroup>
        <EuiSpacer size="m" />
        <EuiFieldSearch
          compressed
          fullWidth
          incremental
          value={filterSearch}
          onChange={(event) => setFilterSearch(event.target.value)}
          placeholder={FIND_FILTERS}
          aria-label={FIND_FILTERS}
          data-test-subj="installedRulesFacetSearch"
        />
        <EuiSpacer size="m" />
        <div
          className="eui-yScrollWithShadows"
          css={{
            minBlockSize: 0,
            maxBlockSize: maxHeight ? '40rem' : 'min(40rem, 55dvh)',
            overscrollBehaviorY: 'contain',
            scrollbarGutter: 'stable',
          }}
          data-test-subj="installedRulesFacetScroll"
        >
          <EuiFlexGroup direction="column" gutterSize="s" responsive={false}>
            {hasError && (
              <KbnWarningCallout
                announceOnMount
                size="s"
                title={i18n.translate('xpack.securitySolution.rules.facets.countsError', {
                  defaultMessage: 'Some filter counts are unavailable.',
                })}
              />
            )}
            {ruleGroups.map(renderGroup)}
            {showTags && (
              <TagFacet
                availableTags={tags}
                counts={counts.tags}
                filterTerm={term ? tagTerm : undefined}
              />
            )}
            {stateGroups.length > 0 && (
              <>
                {(ruleGroups.length > 0 || showTags) && <EuiHorizontalRule margin="none" />}
                <EuiText size="xs" color="subdued" role="heading" aria-level={3}>
                  <strong>
                    {i18n.translate('xpack.securitySolution.rules.facets.ruleState', {
                      defaultMessage: 'Rule state',
                    })}
                  </strong>
                </EuiText>
              </>
            )}
            {stateGroups.map(renderGroup)}
            {!showTags && visibleGroups.length === 0 && (
              <EuiText size="s" color="subdued">
                {i18n.translate('xpack.securitySolution.rules.facets.noFilterMatches', {
                  defaultMessage: 'No filters match your search.',
                })}
              </EuiText>
            )}
          </EuiFlexGroup>
        </div>
      </EuiPanel>
    </aside>
  );
};

export const InstalledRulesFiltersLayout = ({ children }: PropsWithChildren) => {
  const {
    state: { filterOptions },
    actions: { setFilterOptions },
  } = useRulesTableContext();
  const { euiTheme } = useEuiTheme();
  const isNarrow = useIsWithinBreakpoints(['xs', 's', 'm']);
  const [isOpen, setIsOpen] = useState(!isNarrow);
  const [appHeader, setAppHeader] = useState<Element | null>(null);
  const [timelineBar, setTimelineBar] = useState<Element | null>(null);
  const { height: appHeaderHeight } = useResizeObserver(appHeader, 'height');
  const { height: timelineHeight } = useResizeObserver(timelineBar, 'height');
  const sidebarId = useGeneratedHtmlId();
  const tableId = useGeneratedHtmlId();

  useEffect(() => {
    setIsOpen(!isNarrow);
  }, [isNarrow]);

  useEffect(() => {
    // App Header and Timeline are rendered by separate Kibana layout components without refs.
    const header = document.querySelector(`[data-test-subj="${APP_HEADER_TEST_SUBJECTS.root}"]`);
    setAppHeader(header && getComputedStyle(header).position === 'sticky' ? header : null);
    setTimelineBar(document.querySelector('[data-test-subj="timeline-bottom-bar-container"]'));
  }, []);

  const sidebarGap = euiTheme.size.s;
  const sidebarOffset = appHeaderHeight + Number.parseFloat(sidebarGap);
  const sidebarHeight = `calc(var(--kbn-application--content-height, 100dvh) - ${
    appHeaderHeight + timelineHeight
  }px - ${sidebarGap} - ${euiTheme.size.l})`;

  const groups = getInstalledRulesFacetGroups(filterOptions, setFilterOptions);
  const activeOptions = groups.flatMap(({ key, label, options }) =>
    options
      .filter(({ isSelected }) => isSelected)
      .map((option) => ({
        ...option,
        key: `${key}-${option.value}`,
        label:
          key === 'enabled' || key === 'source'
            ? option.label
            : getFilterChipLabel(label, option.label),
      }))
  );
  const activeTags = filterOptions.tags.map((tag) => ({
    ...getTagOption(tag, filterOptions.tags, setFilterOptions),
    key: `tag-${tag}`,
    label: getFilterChipLabel(TAG_CHIP_FIELD, tag),
  }));
  const activeFilters = [...activeOptions, ...activeTags];

  const renderToolbar = (onToggle: () => void) => (
    <>
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
        {!isOpen && (
          <EuiFlexItem grow={false}>
            <EuiButton
              iconType="transitionLeftIn"
              color="text"
              size="s"
              aria-expanded={isOpen}
              onClick={onToggle}
              data-test-subj="installedRulesFiltersToggle"
            >
              {activeFilters.length > 0
                ? i18n.translate('xpack.securitySolution.rules.facets.activeFilters', {
                    defaultMessage: 'Filters ({count})',
                    values: { count: activeFilters.length },
                  })
                : FILTERS}
            </EuiButton>
          </EuiFlexItem>
        )}
        <RuleSearchField
          compressed
          placeholder={translations.SEARCH_RULES}
          initialValue={filterOptions.filter}
          onSearch={(filter) => setFilterOptions({ filter: filter.trim() })}
        />
      </EuiFlexGroup>
      {activeFilters.length > 0 && (
        <>
          <EuiSpacer size="s" />
          <EuiFlexGroup gutterSize="xs" wrap responsive={false}>
            {activeFilters.map(({ label, key, toggle }) => (
              <EuiFlexItem key={key} grow={false}>
                <EuiBadge
                  iconType="cross"
                  iconSide="right"
                  iconOnClick={toggle}
                  iconOnClickAriaLabel={i18n.translate(
                    'xpack.securitySolution.rules.facets.remove',
                    {
                      defaultMessage: 'Remove filter {label}',
                      values: { label },
                    }
                  )}
                >
                  {label}
                </EuiBadge>
              </EuiFlexItem>
            ))}
          </EuiFlexGroup>
        </>
      )}
      <EuiSpacer size="s" />
    </>
  );

  const renderSidebar = (onClose: () => void, maxHeight?: string) => (
    <InstalledRulesFacetPanel
      groups={groups}
      hasFilters={activeFilters.length > 0}
      maxHeight={maxHeight}
      onClose={onClose}
    />
  );
  if (isNarrow) {
    return (
      <>
        {renderToolbar(() => setIsOpen(!isOpen))}
        {isOpen && (
          <div id={sidebarId}>
            {renderSidebar(() => setIsOpen(false))}
            <EuiSpacer size="s" />
          </div>
        )}
        {children}
      </>
    );
  }

  return (
    <EuiResizableContainer direction="horizontal">
      {(Panel, ResizeButton, actions) => {
        const toggleSidebar = () => {
          actions.togglePanel?.(sidebarId, { direction: 'left' });
          setIsOpen(!isOpen);
        };
        return (
          <>
            <Panel
              id={sidebarId}
              initialSize={22}
              minSize="220px"
              paddingSize="none"
              scrollable={false}
            >
              {isOpen && (
                <EuiPageSidebar
                  minWidth={0}
                  sticky={appHeaderHeight ? { offset: sidebarOffset } : true}
                  css={{ overflow: 'visible' }}
                >
                  {renderSidebar(toggleSidebar, sidebarHeight)}
                </EuiPageSidebar>
              )}
            </Panel>
            <ResizeButton />
            <Panel
              id={tableId}
              initialSize={78}
              minSize="520px"
              paddingSize="none"
              css={isOpen && { paddingInlineStart: euiTheme.size.l }}
            >
              {renderToolbar(toggleSidebar)}
              {children}
            </Panel>
          </>
        );
      }}
    </EuiResizableContainer>
  );
};
