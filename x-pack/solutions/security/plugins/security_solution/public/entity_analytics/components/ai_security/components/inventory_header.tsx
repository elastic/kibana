/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiButtonEmpty,
  EuiFieldSearch,
  EuiFilterButton,
  EuiFilterGroup,
  EuiFlexGroup,
  EuiFlexItem,
  EuiNotificationBadge,
  EuiSpacer,
  EuiSelect,
  EuiSwitch,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import {
  ASSETS_TITLE,
  FILTER_ALL_ACCOUNTS,
  FILTER_ALL_RULES,
  FILTER_ALL_SOURCES,
  FILTER_LINKED,
  FILTER_RULE_LABEL,
  FILTER_SOURCE_LABEL,
  FILTER_UNLINKED,
  LAST_30_DAYS,
  MOCK_SWITCH,
  SEARCH_PLACEHOLDER,
} from '../translations';

export type LinkFilter = 'all' | 'linked' | 'unlinked';

export interface HeaderOption {
  readonly value: string;
  readonly label: string;
}

export const INVENTORY_HEADER_TEST_ID = 'aiSecurityInventoryHeader';

/**
 * The table's own header: the count of assets, how many accounts are linked to a person as filters,
 * the search, a filter on the source and one on the rule or policy, and the mock data switch.
 */
export const InventoryHeader = ({
  count,
  storeInstalled,
  storeNote,
  linked,
  unlinked,
  linkFilter,
  onLinkFilter,
  search,
  onSearch,
  sourceOptions,
  source,
  onSource,
  ruleOptions,
  rule,
  onRule,
  mockCount,
  includeMock,
  onIncludeMock,
}: {
  count: number;
  storeInstalled: boolean;
  /** With the store off, what it would add, in place of the identity filters. */
  storeNote?: string;
  linked: number;
  unlinked: number;
  linkFilter: LinkFilter;
  onLinkFilter: (filter: LinkFilter) => void;
  search: string;
  onSearch: (search: string) => void;
  sourceOptions: readonly HeaderOption[];
  source: string;
  onSource: (source: string) => void;
  ruleOptions: readonly HeaderOption[];
  rule: string;
  onRule: (rule: string) => void;
  mockCount: number;
  includeMock: boolean;
  onIncludeMock: (include: boolean) => void;
}) => (
  <div data-test-subj={INVENTORY_HEADER_TEST_ID}>
    {/* Line one: the heading, its count and the scope. */}
    <EuiFlexGroup gutterSize="s" alignItems="baseline" responsive={false} wrap>
      <EuiFlexItem grow={false}>
        <EuiTitle size="s">
          <h3>{ASSETS_TITLE}</h3>
        </EuiTitle>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiNotificationBadge color="subdued" data-test-subj="aiSecurityAssetCount">
          {count}
        </EuiNotificationBadge>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiText size="xs" color="subdued">
          {LAST_30_DAYS}
        </EuiText>
      </EuiFlexItem>
    </EuiFlexGroup>
    {/* Line two: the identity filters, or with the store off what it would add. */}
    <EuiSpacer size="s" />
    {storeInstalled ? (
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
        <EuiFlexItem grow={false}>
          <EuiFilterGroup compressed data-test-subj="aiSecurityLinkedAccounts">
            <EuiFilterButton
              isToggle
              isSelected={linkFilter === 'linked'}
              hasActiveFilters={linkFilter === 'linked'}
              iconType={linkFilter === 'linked' ? 'check' : undefined}
              onClick={() => onLinkFilter(linkFilter === 'linked' ? 'all' : 'linked')}
              data-test-subj="aiSecurityShowLinked"
            >
              {FILTER_LINKED(linked)}
            </EuiFilterButton>
            <EuiFilterButton
              isToggle
              isSelected={linkFilter === 'unlinked'}
              hasActiveFilters={linkFilter === 'unlinked'}
              iconType={linkFilter === 'unlinked' ? 'check' : undefined}
              onClick={() => onLinkFilter(linkFilter === 'unlinked' ? 'all' : 'unlinked')}
              data-test-subj="aiSecurityShowUnlinked"
            >
              {FILTER_UNLINKED(unlinked)}
            </EuiFilterButton>
          </EuiFilterGroup>
        </EuiFlexItem>
        {linkFilter !== 'all' && (
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty size="xs" onClick={() => onLinkFilter('all')}>
              {FILTER_ALL_ACCOUNTS}
            </EuiButtonEmpty>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
    ) : (
      storeNote && (
        <EuiText size="xs" color="subdued" data-test-subj="aiSecurityStoreAdds">
          {storeNote}
        </EuiText>
      )
    )}
    {/* Line three: search, the two filters and the mock switch, at one density. */}
    <EuiSpacer size="s" />
    <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
      <EuiFlexItem css={{ minWidth: 220 }}>
        <EuiFieldSearch
          compressed
          fullWidth
          incremental
          value={search}
          onChange={(event) => onSearch(event.target.value)}
          placeholder={SEARCH_PLACEHOLDER}
          aria-label={SEARCH_PLACEHOLDER}
          data-test-subj="aiSecuritySearch"
        />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiSelect
          compressed
          aria-label={FILTER_SOURCE_LABEL}
          options={[{ value: '', text: FILTER_ALL_SOURCES }, ...toOptions(sourceOptions)]}
          value={source}
          onChange={(event) => onSource(event.target.value)}
          data-test-subj="aiSecuritySourceFilter"
        />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiSelect
          compressed
          aria-label={FILTER_RULE_LABEL}
          options={[{ value: '', text: FILTER_ALL_RULES }, ...toOptions(ruleOptions)]}
          value={rule}
          onChange={(event) => onRule(event.target.value)}
          css={{ maxWidth: 280 }}
          data-test-subj="aiSecurityRuleFilter"
        />
      </EuiFlexItem>
      {mockCount > 0 && (
        <EuiFlexItem grow={false}>
          <EuiSwitch
            compressed
            label={MOCK_SWITCH(mockCount)}
            checked={includeMock}
            onChange={(event) => onIncludeMock(event.target.checked)}
            data-test-subj="aiSecurityMockSwitch"
          />
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
  </div>
);

const toOptions = (options: readonly HeaderOption[]) =>
  options.map(({ value, label }) => ({ value, text: label }));
