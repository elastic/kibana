/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiBadge,
  EuiFieldSearch,
  EuiFlexGroup,
  EuiFlexItem,
  EuiInputPopover,
  EuiText,
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React, { useMemo, useState } from 'react';
import { useOwnershipServices, useOwnershipTeams } from '../../data/ownership/use_ownership_api';
import {
  SEARCH_KEYS,
  buildSearchSuggestions,
  parseSearchTokens,
  type ColumnFilterKey,
  type ColumnFilters,
  type SearchSuggestion,
} from './investigation_search_tokens';

interface Props {
  query: string;
  filters: ColumnFilters;
  onChange: (next: { query: string; filters: ColumnFilters }) => void;
}

const PLACEHOLDER = i18n.translate('xpack.nightshift.investigationSearch.placeholder', {
  defaultMessage: 'Search, or type responsible:, impacted-team:, causal: or impacted-service:',
});

/**
 * The search box for Investigations. Typing a word offers the keys and the teams and services
 * that match it; picking a key waits for its value, picking a value filters that column (shown
 * as a removable badge). Anything else is searched as text.
 */
export const InvestigationSearch = ({ query, filters, onChange }: Props) => {
  const { euiTheme } = useEuiTheme();
  const [draft, setDraft] = useState(query);
  const [lastQuery, setLastQuery] = useState(query);
  const [isOpen, setIsOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [focused, setFocused] = useState(false);
  const [navigated, setNavigated] = useState(false);
  // Teams and services are fetched once the box is first used.
  const enabled = focused || draft.includes(':');
  const { data: teamData } = useOwnershipTeams({ enabled });
  const { data: serviceData } = useOwnershipServices({ enabled });

  // Back and Forward change the query without the box knowing.
  if (query !== lastQuery) {
    setLastQuery(query);
    setDraft(query);
  }

  const suggestions = useMemo(
    () =>
      buildSearchSuggestions({
        input: draft,
        teams: (teamData?.teams ?? []).map(({ slug, name }) => ({ value: slug, label: name })),
        services: (serviceData?.services ?? []).map(({ name }) => ({ value: name, label: name })),
        active: filters,
      }),
    [draft, teamData?.teams, serviceData?.services, filters]
  );

  const submit = (text: string, extra: ColumnFilters = {}) => {
    const parsed = parseSearchTokens(text);
    const merged: ColumnFilters = { ...filters };
    for (const { key } of SEARCH_KEYS) {
      const values = [
        ...(filters[key] ?? []),
        ...(parsed.filters[key] ?? []),
        ...(extra[key] ?? []),
      ];
      if (values.length) {
        merged[key] = [...new Set(values)];
      }
    }
    setLastQuery(parsed.text);
    setDraft(parsed.text);
    setIsOpen(false);
    onChange({ query: parsed.text, filters: merged });
  };

  const pick = (suggestion: SearchSuggestion) => {
    // Take the word being typed out of the draft.
    const before = draft.replace(/\S*$/, '');
    if (suggestion.type === 'key') {
      setDraft(`${before}${suggestion.key.typed}:`);
      setActive(0);
      setIsOpen(true);
      return;
    }
    submit(before.trim(), { [suggestion.key.key]: [suggestion.value as string] });
  };

  const remove = (key: ColumnFilterKey, value: string) => {
    const next = { ...filters, [key]: (filters[key] ?? []).filter((v) => v !== value) };
    if (!next[key]?.length) {
      delete next[key];
    }
    onChange({ query, filters: next });
  };

  const badges = SEARCH_KEYS.flatMap(({ key, label }) =>
    (filters[key] ?? []).map((value) => ({ key, label, value }))
  );
  const open = isOpen && suggestions.length > 0;

  return (
    <EuiFlexGroup direction="column" gutterSize="xs" responsive={false}>
      <EuiFlexItem>
        <EuiInputPopover
          fullWidth
          isOpen={open}
          closePopover={() => setIsOpen(false)}
          disableFocusTrap
          panelPaddingSize="none"
          input={
            <EuiFieldSearch
              data-test-subj="nightshiftInvestigationsPageSearch"
              placeholder={PLACEHOLDER}
              value={draft}
              isClearable
              fullWidth
              onFocus={() => {
                setFocused(true);
                setIsOpen(true);
              }}
              onChange={(event) => {
                setDraft(event.target.value);
                setActive(0);
                setNavigated(false);
                setIsOpen(true);
              }}
              onKeyDown={(event) => {
                if (!open) {
                  return;
                }
                if (event.key === 'ArrowDown') {
                  event.preventDefault();
                  setNavigated(true);
                  setActive((index) => (index + 1) % suggestions.length);
                } else if (event.key === 'ArrowUp') {
                  event.preventDefault();
                  setNavigated(true);
                  setActive((index) => (index - 1 + suggestions.length) % suggestions.length);
                } else if (event.key === 'Tab' || event.key === 'Enter') {
                  // Enter takes a suggestion only when one was chosen with the arrows or the
                  // word has a key before a colon; otherwise it searches what was typed.
                  const choice = suggestions[active];
                  const word = draft.match(/\S*$/)?.[0] ?? '';
                  if (choice && (event.key === 'Tab' || navigated || word.includes(':'))) {
                    event.preventDefault();
                    event.stopPropagation();
                    pick(choice);
                  }
                } else if (event.key === 'Escape') {
                  setIsOpen(false);
                }
              }}
              onSearch={(value) => submit(value)}
            />
          }
        >
          <div
            role="listbox"
            data-test-subj="nightshiftInvestigationSearchSuggestions"
            css={{ listStyle: 'none', margin: 0, padding: euiTheme.size.xs }}
          >
            {suggestions.map((suggestion, index) => (
              <div
                key={`${suggestion.type}-${suggestion.key.key}-${suggestion.value ?? ''}`}
                role="option"
                aria-selected={index === active}
                tabIndex={-1}
                data-test-subj={`nightshiftInvestigationSuggestion-${suggestion.key.key}${
                  suggestion.value ? `-${suggestion.value}` : ''
                }`}
                onMouseDown={(event) => {
                  event.preventDefault();
                  pick(suggestion);
                }}
                onMouseEnter={() => setActive(index)}
                css={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  gap: euiTheme.size.m,
                  padding: `${euiTheme.size.xs} ${euiTheme.size.s}`,
                  borderRadius: euiTheme.border.radius.small,
                  cursor: 'pointer',
                  background:
                    index === active ? euiTheme.colors.backgroundBaseInteractiveHover : undefined,
                }}
              >
                <EuiText size="s">
                  {suggestion.type === 'key' ? (
                    <strong>{suggestion.label}</strong>
                  ) : (
                    suggestion.label
                  )}
                </EuiText>
                <EuiText size="xs" color="subdued">
                  {suggestion.hint}
                </EuiText>
              </div>
            ))}
          </div>
        </EuiInputPopover>
      </EuiFlexItem>
      {badges.length > 0 ? (
        <EuiFlexItem>
          <EuiFlexGroup
            gutterSize="xs"
            responsive={false}
            wrap
            data-test-subj="nightshiftInvestigationSearchBadges"
          >
            {badges.map(({ key, label, value }) => (
              <EuiFlexItem grow={false} key={`${key}-${value}`}>
                <EuiBadge
                  color="hollow"
                  iconType="cross"
                  iconSide="right"
                  iconOnClick={() => remove(key, value)}
                  iconOnClickAriaLabel={i18n.translate(
                    'xpack.nightshift.investigationSearch.removeFilter',
                    { defaultMessage: 'Remove {label} {value}', values: { label, value } }
                  )}
                  data-test-subj={`nightshiftInvestigationSearchBadge-${key}-${value}`}
                >
                  {`${label}: ${value}`}
                </EuiBadge>
              </EuiFlexItem>
            ))}
          </EuiFlexGroup>
        </EuiFlexItem>
      ) : null}
    </EuiFlexGroup>
  );
};
