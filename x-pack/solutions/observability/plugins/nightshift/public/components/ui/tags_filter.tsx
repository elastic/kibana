/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import {
  EuiFilterButton,
  EuiNotificationBadge,
  EuiPopover,
  EuiPopoverFooter,
  EuiSelectable,
  EuiText,
  useEuiTheme,
  type EuiSelectableOption,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React, { useMemo, useState } from 'react';
import { useFetchInvestigationTags } from '../../data/investigations/use_fetch_investigation_tags';

const TAGS_LABEL = i18n.translate('xpack.nightshift.tagsFilter.label', { defaultMessage: 'Tags' });

const SEARCH_PLACEHOLDER = i18n.translate('xpack.nightshift.tagsFilter.searchPlaceholder', {
  defaultMessage: 'Filter tags, e.g. team: or checkout',
});

const SEMANTICS_NOTE = i18n.translate('xpack.nightshift.tagsFilter.semanticsNote', {
  defaultMessage: 'Same key: matches any. Different keys: matches all.',
});

const NO_TAGS = i18n.translate('xpack.nightshift.tagsFilter.empty', {
  defaultMessage: 'No investigation has tags yet.',
});

interface TagsFilterProps {
  selected: string[];
  onChange: (selected: string[]) => void;
  testSubject: string;
}

type TagOption = EuiSelectableOption<{ value?: string }>;

const keyOf = (tag: string) => tag.slice(0, tag.indexOf(':'));

/**
 * Filter by `key:value` tags. Type to narrow the list (matches anywhere in the tag, so `team:`
 * lists every team and `check` finds `service:checkout`). Tags are grouped by key, with counts.
 */
export const TagsFilter = ({ selected, onChange, testSubject }: TagsFilterProps) => {
  const { euiTheme } = useEuiTheme();
  const [isOpen, setIsOpen] = useState(false);
  const { tags, isLoading } = useFetchInvestigationTags();

  const options = useMemo<TagOption[]>(() => {
    const counts = new Map(tags.map(({ tag, count }) => [tag, count]));
    // A selected tag stays listed even when no investigation in view carries it any more.
    for (const tag of selected) {
      if (!counts.has(tag)) counts.set(tag, 0);
    }
    const byKey = new Map<string, string[]>();
    for (const tag of [...counts.keys()].sort()) {
      const key = keyOf(tag);
      byKey.set(key, [...(byKey.get(key) ?? []), tag]);
    }
    return [...byKey.entries()].flatMap(([key, keyTags]): TagOption[] => [
      { label: key, isGroupLabel: true, key: `group-${key}` },
      ...keyTags.map((tag): TagOption => ({
        key: tag,
        value: tag,
        label: tag,
        checked: selected.includes(tag) ? 'on' : undefined,
        append: (
          <EuiNotificationBadge color="subdued" size="s">
            {counts.get(tag)}
          </EuiNotificationBadge>
        ),
        'data-test-subj': `${testSubject}Option-${tag}`,
      })),
    ]);
  }, [selected, tags, testSubject]);

  return (
    <EuiPopover
      aria-label={TAGS_LABEL}
      button={
        <EuiFilterButton
          data-test-subj={`${testSubject}Button`}
          iconType="chevronSingleDown"
          isSelected={isOpen}
          numFilters={tags.length}
          hasActiveFilters={selected.length > 0}
          numActiveFilters={selected.length}
          onClick={() => setIsOpen((current) => !current)}
        >
          {TAGS_LABEL}
        </EuiFilterButton>
      }
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      panelPaddingSize="none"
    >
      <EuiSelectable<{ value?: string }>
        aria-label={TAGS_LABEL}
        searchable
        searchProps={{
          placeholder: SEARCH_PLACEHOLDER,
          compressed: true,
          'data-test-subj': `${testSubject}Search`,
        }}
        options={options}
        isLoading={isLoading}
        emptyMessage={NO_TAGS}
        onChange={(nextOptions) =>
          onChange(
            nextOptions
              .filter(({ checked, value }) => checked === 'on' && value)
              .map(({ value }) => value as string)
          )
        }
        listProps={{ isVirtualized: options.length > 50, bordered: false }}
        height={options.length > 8 ? 320 : undefined}
      >
        {(list, search) => (
          <div
            css={css`
              inline-size: ${euiTheme.base * 20}px;
            `}
          >
            <div
              css={css`
                padding: ${euiTheme.size.s};
              `}
            >
              {search}
            </div>
            {list}
          </div>
        )}
      </EuiSelectable>
      <EuiPopoverFooter data-test-subj={`${testSubject}Note`}>
        <EuiText size="xs" color="subdued">
          {SEMANTICS_NOTE}
        </EuiText>
      </EuiPopoverFooter>
    </EuiPopover>
  );
};
