/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import {
  EuiBadge,
  EuiComboBox,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiNotificationBadge,
  EuiText,
  type EuiComboBoxOptionOption,
  type IconType,
} from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import { isEntryState } from './entry_state';
import { FILTER_KEYS, type FilterKey, type FilterValues } from './facets';
import {
  buildSuggestions,
  getKeyLabel,
  parseKeyPrefix,
  type Suggestion,
  type SuggestionValue,
} from './suggestions';

const SEPARATOR = '\u0000';

const PAUSED_TEXT = i18n.translate('xpack.nightshift.knowledge.search.paused', {
  defaultMessage: 'Paused while viewing relationships',
});

/** `state:known,suggested` typed in full: the states it names, or undefined if it is not that. */
export const parseStateInput = (input: string): string[] | undefined => {
  const { key, text } = parseKeyPrefix(input);
  if (key !== 'state') {
    return undefined;
  }
  const states = [
    ...new Set(
      text
        .split(/[,\s|]+/)
        .map((word) => word.trim().toLowerCase())
        .filter(Boolean)
    ),
  ];
  return states.length > 0 && states.every(isEntryState) ? states : undefined;
};

export const encodePill = (key: FilterKey, value: string) => `${key}${SEPARATOR}${value}`;
export const decodePill = (encoded: string): { key: FilterKey; value: string } => {
  const [key, ...rest] = encoded.split(SEPARATOR);
  return { key: key as FilterKey, value: rest.join(SEPARATOR) };
};

/** The filters a set of pills stands for: same key OR'd, different keys AND'd. */
export const filtersFromPills = (pills: string[]): FilterValues => {
  const filters: FilterValues = {};
  for (const pill of pills) {
    const { key, value } = decodePill(pill);
    filters[key] = [...(filters[key] ?? []), value];
  }
  return filters;
};

export const pillsFromFilters = (filters: FilterValues): string[] =>
  FILTER_KEYS.flatMap((key) => (filters[key] ?? []).map((value) => encodePill(key, value)));

type Option = EuiComboBoxOptionOption<string> & { suggestion?: Suggestion };

/**
 * Search by key and value. Typing only suggests; nothing narrows until a suggestion is picked,
 * which becomes a pill. Pills share their state with the filter dropdowns.
 */
export const SearchPills = ({
  filters,
  vocabulary,
  countWith,
  labelOf,
  iconOf,
  onChange,
  paused = false,
}: {
  filters: FilterValues;
  vocabulary: Map<FilterKey, SuggestionValue[]>;
  countWith: (key: FilterKey, value: string) => number;
  labelOf: (key: FilterKey, value: string) => string;
  iconOf: (key: FilterKey, value: string) => { icon?: IconType; color?: string };
  onChange: (filters: FilterValues) => void;
  /**
   * The filters are on hold (the relationships view ignores them): the pills stay in view, muted
   * and not removable, and take effect again when the relationships view is left.
   */
  paused?: boolean;
}) => {
  const [input, setInput] = useState('');

  const suggestions = useMemo(
    () => buildSuggestions({ input, vocabulary, active: filters, countWith }),
    [input, vocabulary, filters, countWith]
  );

  const options: Option[] = useMemo(() => {
    const grouped: Option[] = [];
    let lastKey: FilterKey | undefined;
    for (const suggestion of suggestions) {
      if (suggestion.key !== lastKey) {
        grouped.push({
          label: getKeyLabel(suggestion.key),
          isGroupLabelOption: true,
          key: `group-${suggestion.key}`,
        });
        lastKey = suggestion.key;
      }
      grouped.push({
        key: encodePill(suggestion.key, suggestion.value),
        value: encodePill(suggestion.key, suggestion.value),
        label:
          suggestion.key === 'text'
            ? i18n.translate('xpack.nightshift.knowledge.search.textSuggestion', {
                defaultMessage: 'Search text for “{text}”',
                values: { text: suggestion.value },
              })
            : `${getKeyLabel(suggestion.key)}: ${suggestion.label}`,
        suggestion,
        'data-test-subj': `nightshiftKnowledgeSuggestion-${suggestion.key}-${suggestion.value}`,
      });
    }
    return grouped;
  }, [suggestions]);

  const selected: Option[] = pillsFromFilters(filters).map((pill) => {
    const { key, value } = decodePill(pill);
    return {
      key: pill,
      value: pill,
      label: `${getKeyLabel(key)}: ${labelOf(key, value)}`,
      'data-test-subj': `nightshiftKnowledgePill-${key}-${value}`,
      ...(paused ? { className: 'nightshiftKnowledgePausedPill', title: PAUSED_TEXT } : {}),
    };
  });

  const renderOption = (option: Option) => {
    const suggestion = option.suggestion;
    if (!suggestion) {
      return option.label;
    }
    const { icon, color } = iconOf(suggestion.key, suggestion.value);
    return (
      <EuiFlexGroup
        gutterSize="s"
        alignItems="center"
        responsive={false}
        className={css`
          opacity: ${suggestion.count === 0 ? 0.5 : 1};
        `}
      >
        <EuiFlexItem grow={false}>
          <EuiBadge color="hollow">{getKeyLabel(suggestion.key)}</EuiBadge>
        </EuiFlexItem>
        {icon ? (
          <EuiFlexItem grow={false}>
            <EuiIcon type={icon} color={color} size="s" aria-hidden />
          </EuiFlexItem>
        ) : null}
        <EuiFlexItem
          className={css`
            min-width: 0;
          `}
        >
          <EuiText
            size="s"
            className={css`
              overflow: hidden;
              text-overflow: ellipsis;
              white-space: nowrap;
            `}
          >
            {suggestion.key === 'text' ? option.label : suggestion.label}
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiNotificationBadge color="subdued" size="s">
            {suggestion.count}
          </EuiNotificationBadge>
        </EuiFlexItem>
      </EuiFlexGroup>
    );
  };

  const pausedWithFilters = paused && selected.length > 0;
  return (
    <>
      <EuiComboBox<string>
        fullWidth
        async
        isDisabled={pausedWithFilters}
        isClearable={!pausedWithFilters}
        compressed={false}
        aria-label={i18n.translate('xpack.nightshift.knowledge.search.label', {
          defaultMessage: 'Search the wiki',
        })}
        placeholder={i18n.translate('xpack.nightshift.knowledge.search.placeholder', {
          defaultMessage: 'Search by team, service, type, source… or type text',
        })}
        options={options}
        selectedOptions={selected}
        renderOption={renderOption}
        rowHeight={32}
        noSuggestions={input.trim().length === 0}
        onSearchChange={setInput}
        onChange={(next) => {
          onChange(filtersFromPills(next.map((option) => option.value ?? '')));
          setInput('');
        }}
        // Enter on free text searches the text, as the plain "Search text" suggestion would.
        onCreateOption={(text) => {
          const value = text.trim();
          const states = parseStateInput(value);
          if (states) {
            const current = filters.state ?? [];
            onChange({
              ...filters,
              state: [...current, ...states.filter((s) => !current.includes(s))],
            });
          } else if (value.length > 0) {
            onChange({ ...filters, text: [...(filters.text ?? []), value] });
          }
          setInput('');
        }}
        customOptionText={i18n.translate('xpack.nightshift.knowledge.search.custom', {
          defaultMessage: 'Search text for “{searchValue}”',
        })}
        data-test-subj="nightshiftKnowledgeSearch"
      />
      {pausedWithFilters ? (
        <EuiText size="xs" color="subdued" data-test-subj="nightshiftKnowledgePausedNote">
          {PAUSED_TEXT}
        </EuiText>
      ) : null}
    </>
  );
};
