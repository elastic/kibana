/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import type { PropsWithChildren } from 'react';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { KbnWarningCallout } from '@kbn/ui-callout';
import {
  EuiAccordion,
  EuiBadge,
  EuiButtonEmpty,
  EuiCheckbox,
  EuiFieldSearch,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiResizableContainer,
  EuiSpacer,
  EuiText,
  EuiTitle,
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
const TAG_PAGE_SIZE = 8;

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
      {options.map(({ label, value, isSelected, toggle }) => {
        // Tag aggregations return only the top buckets. A missing tag count is unknown.
        const count = counts?.[value] ?? (counts && !isTagFacet ? 0 : undefined);
        return (
          <EuiCheckbox
            key={value}
            id={`${optionsId}-${encodeURIComponent(value)}`}
            checked={isSelected}
            onChange={toggle}
            label={
              <span
                css={css`
                  display: flex;
                  align-items: baseline;
                  justify-content: space-between;
                  gap: ${euiTheme.size.s};
                `}
              >
                <span
                  css={css`
                    overflow-wrap: anywhere;
                  `}
                >
                  {label}
                </span>
                {count !== undefined && (
                  <EuiText
                    size="xs"
                    color="subdued"
                    component="span"
                    css={css`
                      font-variant-numeric: tabular-nums;
                    `}
                  >
                    {count.toLocaleString()}
                  </EuiText>
                )}
              </span>
            }
          />
        );
      })}
    </div>
  );
};

interface FacetSectionProps extends FacetChoicesProps {
  label: string;
  initiallyOpen?: boolean;
}

const FacetSection = ({ label, initiallyOpen, ...choices }: FacetSectionProps) => {
  const id = useGeneratedHtmlId();
  const selectedCount = choices.options.filter(({ isSelected }) => isSelected).length;
  return (
    <>
      <EuiAccordion
        id={id}
        buttonContent={<strong>{label}</strong>}
        extraAction={selectedCount ? <EuiBadge>{selectedCount}</EuiBadge> : undefined}
        initialIsOpen={initiallyOpen || selectedCount > 0}
      >
        <EuiSpacer size="s" />
        <FacetChoices {...choices} />
      </EuiAccordion>
      <EuiHorizontalRule margin="s" />
    </>
  );
};

const TagFacet = ({ counts }: { counts?: Record<string, number> }) => {
  const {
    state: {
      filterOptions: { tags },
    },
    actions: { setFilterOptions },
  } = useRulesTableContext();
  const { data } = useRuleManagementFilters();
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(TAG_PAGE_SIZE);
  const id = useGeneratedHtmlId();
  const knownTags = new Set([
    ...tags,
    ...Object.keys(counts ?? {}),
    ...(data?.aggregated_fields.tags ?? []),
  ]);
  const needle = query.trim().toLocaleLowerCase();
  const matches = [...knownTags].filter((tag) => tag.toLocaleLowerCase().includes(needle));

  return (
    <EuiAccordion id={id} buttonContent={<strong>{translations.TAGS}</strong>} initialIsOpen>
      <EuiSpacer size="s" />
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
      />
      <EuiSpacer size="s" />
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
        <EuiButtonEmpty size="xs" onClick={() => setLimit(limit + TAG_PAGE_SIZE)}>
          {i18n.translate('xpack.securitySolution.rules.facets.showMoreTags', {
            defaultMessage: 'Show more tags',
          })}
        </EuiButtonEmpty>
      )}
    </EuiAccordion>
  );
};

interface InstalledRulesFacetPanelProps {
  groups: FacetGroup[];
  hasFilters: boolean;
}

const InstalledRulesFacetPanel = ({ groups, hasFilters }: InstalledRulesFacetPanelProps) => {
  const {
    state: { filterOptions },
    actions: { setFilterOptions },
  } = useRulesTableContext();
  const { counts, hasError } = useInstalledRulesFacetCounts(filterOptions);

  return (
    <aside aria-label={FILTERS} data-test-subj="installedRulesFacetPanel">
      <EuiFlexGroup
        gutterSize="none"
        alignItems="center"
        justifyContent="spaceBetween"
        responsive={false}
      >
        <EuiTitle size="xs">
          <h2>{FILTERS}</h2>
        </EuiTitle>
        {hasFilters && (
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
        )}
      </EuiFlexGroup>
      <EuiHorizontalRule margin="s" />
      {hasError && (
        <KbnWarningCallout
          announceOnMount
          size="s"
          title={i18n.translate('xpack.securitySolution.rules.facets.countsError', {
            defaultMessage: 'Some filter counts are unavailable.',
          })}
        />
      )}
      {groups.map(({ label, key, options }) => (
        <FacetSection
          key={key}
          label={label}
          options={options}
          counts={counts[key]}
          initiallyOpen={key !== 'type' && key !== 'lastRunOutcome'}
        />
      ))}
      <TagFacet counts={counts.tags} />
    </aside>
  );
};

export const InstalledRulesFiltersLayout = ({ children }: PropsWithChildren) => {
  const {
    state: { filterOptions },
    actions: { setFilterOptions },
  } = useRulesTableContext();
  const [isOpen, setIsOpen] = useState(true);
  const [sidebarSize, setSidebarSize] = useState(22);
  const sidebarId = useGeneratedHtmlId();
  const tableId = useGeneratedHtmlId();
  const isNarrow = useIsWithinBreakpoints(['xs', 's', 'm']);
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

  const toolbar = (
    <>
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty
            iconType={isOpen ? 'transitionLeftOut' : 'transitionLeftIn'}
            size="s"
            aria-expanded={isOpen}
            aria-controls={isOpen ? sidebarId : undefined}
            onClick={() => setIsOpen(!isOpen)}
            data-test-subj="installedRulesFiltersToggle"
          >
            {activeFilters.length > 0
              ? i18n.translate('xpack.securitySolution.rules.facets.activeFilters', {
                  defaultMessage: 'Filters ({count})',
                  values: { count: activeFilters.length },
                })
              : FILTERS}
          </EuiButtonEmpty>
        </EuiFlexItem>
        <RuleSearchField
          initialValue={filterOptions.filter}
          onSearch={(filter) => setFilterOptions({ filter: filter.trim() })}
        />
      </EuiFlexGroup>
      {!isOpen && activeFilters.length > 0 && (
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

  const sidebar = (
    <InstalledRulesFacetPanel groups={groups} hasFilters={activeFilters.length > 0} />
  );
  if (isNarrow) {
    return (
      <>
        {toolbar}
        {isOpen && (
          <div id={sidebarId}>
            {sidebar}
            <EuiHorizontalRule />
          </div>
        )}
        {children}
      </>
    );
  }

  return (
    <EuiResizableContainer
      direction="horizontal"
      onPanelWidthChange={(sizes) => {
        const width = sizes[sidebarId];
        if (width !== undefined && Number.isFinite(width)) {
          setSidebarSize(width);
        }
      }}
    >
      {(Panel, ResizeButton) => (
        <>
          {isOpen && (
            <Panel id={sidebarId} size={sidebarSize} minSize="220px" paddingSize="s">
              {sidebar}
            </Panel>
          )}
          {isOpen && <ResizeButton />}
          <Panel
            id={tableId}
            size={isOpen ? 100 - sidebarSize : 100}
            minSize="520px"
            paddingSize={isOpen ? 's' : 'none'}
          >
            {toolbar}
            {children}
          </Panel>
        </>
      )}
    </EuiResizableContainer>
  );
};
