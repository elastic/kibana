/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useState } from 'react';
import type { PropsWithChildren } from 'react';
import { css } from '@emotion/react';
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
  EuiResizableContainer,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useEuiTheme,
  useGeneratedHtmlId,
  useIsWithinBreakpoints,
} from '@elastic/eui';
import * as translations from '../../../../common/translations';
import { useRuleManagementFilters } from '../../../../rule_management/logic/use_rule_management_filters';
import { useRulesTableContext } from '../rules_table/rules_table_context';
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
const TAG_PAGE_SIZE = 8;

const matchesFilterSearch = (value: string, term: string) =>
  value.toLocaleLowerCase().includes(term);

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
      initialIsOpen={initiallyOpen || Boolean(selectedCount)}
      forceState={searching ? 'open' : undefined}
    >
      <EuiSpacer size="xs" />
      {children}
    </EuiAccordion>
  );
};

interface TagFacetProps {
  availableTags: string[];
  counts?: Record<string, number>;
  searching: boolean;
}

const TagFacet = ({ availableTags, counts, searching }: TagFacetProps) => {
  const {
    state: {
      filterOptions: { tags },
    },
    actions: { setFilterOptions },
  } = useRulesTableContext();
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(TAG_PAGE_SIZE);
  const needle = query.trim().toLocaleLowerCase();
  const matches = searching
    ? availableTags
    : availableTags.filter((tag) => matchesFilterSearch(tag, needle));

  return (
    <FacetSection label={translations.TAGS} searching={searching} selectedCount={tags.length}>
      {!searching && (
        <>
          <EuiFieldSearch
            compressed
            fullWidth
            incremental
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setLimit(TAG_PAGE_SIZE);
            }}
            placeholder={translations.SEARCH_TAGS}
            aria-label={translations.SEARCH_TAGS}
            data-test-subj="installedRulesTagSearch"
          />
          <EuiSpacer size="s" />
        </>
      )}
      <FacetChoices
        options={matches.slice(0, limit).map((tag) => getTagOption(tag, tags, setFilterOptions))}
        counts={counts}
        isTagFacet
      />
      {matches.length === 0 && (
        <EuiText size="xs" color="subdued">
          {translations.NO_TAGS_AVAILABLE}
        </EuiText>
      )}
      {matches.length > limit && (
        <EuiButtonEmpty size="xs" flush="left" onClick={() => setLimit(limit + TAG_PAGE_SIZE)}>
          {i18n.translate('xpack.securitySolution.rules.facets.showMoreTags', {
            defaultMessage: 'Show more tags',
          })}
        </EuiButtonEmpty>
      )}
    </FacetSection>
  );
};

interface InstalledRulesFacetPanelProps {
  groups: FacetGroup[];
  hasFilters: boolean;
  onClose: () => void;
}

const InstalledRulesFacetPanel = ({
  groups,
  hasFilters,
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
  const tags = [
    ...new Set([
      ...filterOptions.tags,
      ...Object.keys(counts.tags ?? {}),
      ...(data?.aggregated_fields.tags ?? []),
    ]),
  ];
  const visibleTags = matchesFilterSearch(translations.TAGS, term)
    ? tags
    : tags.filter((tag) => matchesFilterSearch(tag, term));
  const showTags = !term || visibleTags.length > 0;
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
      <EuiPanel hasBorder hasShadow={false} paddingSize="m">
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
          css={{ maxBlockSize: 'min(40rem, 55dvh)' }}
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
                availableTags={visibleTags}
                counts={counts.tags}
                searching={Boolean(term)}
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
  const sidebarId = useGeneratedHtmlId();
  const tableId = useGeneratedHtmlId();

  useEffect(() => {
    setIsOpen(!isNarrow);
  }, [isNarrow]);

  const groups = getInstalledRulesFacetGroups(filterOptions, setFilterOptions);
  const activeOptions = groups.flatMap(({ key, options }) =>
    options
      .filter(({ isSelected }) => isSelected)
      .map((option) => ({ ...option, key: `${key}-${option.value}` }))
  );
  const activeTags = filterOptions.tags.map((tag) => ({
    ...getTagOption(tag, filterOptions.tags, setFilterOptions),
    key: `tag-${tag}`,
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

  const renderSidebar = (onClose: () => void) => (
    <InstalledRulesFacetPanel
      groups={groups}
      hasFilters={activeFilters.length > 0}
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
                <EuiPageSidebar minWidth={0} sticky>
                  {renderSidebar(toggleSidebar)}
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
