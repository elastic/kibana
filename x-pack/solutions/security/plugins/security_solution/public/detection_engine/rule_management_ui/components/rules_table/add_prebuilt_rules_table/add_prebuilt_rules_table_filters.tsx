/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFilterGroup, EuiFlexGroup, EuiFlexItem } from '@elastic/eui';
import { isEqual } from 'lodash/fp';
import React, { useCallback } from 'react';
import styled from 'styled-components';
import * as i18n from './translations';
import { TagsFilterPopover } from '../rules_table_filters/tags_filter_popover';
import { RuleSearchField } from '../rules_table_filters/rule_search_field';
import { useAddPrebuiltRulesTableContext } from './add_prebuilt_rules_table_context';
import { AiSearchButton } from '../ai_search/ai_search_button';
import * as aiSearchI18n from '../ai_search/translations';

const FilterWrapper = styled(EuiFlexGroup)`
  margin-bottom: ${({ theme }) => theme.eui.euiSizeM};
`;

/**
 * Collection of filters for filtering data within the Add Prebuilt Rules table.
 * Contains search bar and tag selection
 */
const AddPrebuiltRulesTableFiltersComponent = () => {
  const {
    state: { filterOptions, tags, isAiSearchAvailable },
    actions: { setFilterOptions },
  } = useAddPrebuiltRulesTableContext();

  const { tags: selectedTags } = filterOptions;
  const isAiSearchOn = isAiSearchAvailable && filterOptions.aiSearch;

  const handleOnSearch = useCallback(
    (nameFilter: string) => {
      setFilterOptions((filters) => ({
        ...filters,
        name: nameFilter.trim(),
      }));
    },
    [setFilterOptions]
  );

  const handleSelectedTags = useCallback(
    (newTags: string[]) => {
      if (!isEqual(newTags, selectedTags)) {
        setFilterOptions((filters) => ({
          ...filters,
          tags: newTags,
        }));
      }
    },
    [selectedTags, setFilterOptions]
  );

  return (
    <FilterWrapper gutterSize="m" justifyContent="flexEnd" wrap>
      <RuleSearchField
        initialValue={filterOptions.name}
        onSearch={handleOnSearch}
        placeholder={isAiSearchOn ? aiSearchI18n.AI_SEARCH_PLACEHOLDER : i18n.SEARCH_PLACEHOLDER}
        append={
          isAiSearchAvailable ? (
            <AiSearchButton
              isOn={isAiSearchOn}
              onToggle={() =>
                setFilterOptions((filters) => ({ ...filters, aiSearch: !isAiSearchOn }))
              }
            />
          ) : undefined
        }
      />
      <EuiFlexItem grow={false}>
        <EuiFilterGroup>
          <TagsFilterPopover
            onSelectedTagsChanged={handleSelectedTags}
            selectedTags={selectedTags}
            tags={tags}
            data-test-subj="allRulesTagPopover"
          />
        </EuiFilterGroup>
      </EuiFlexItem>
    </FilterWrapper>
  );
};

AddPrebuiltRulesTableFiltersComponent.displayName = 'AddPrebuiltRulesTableFiltersComponent';

export const AddPrebuiltRulesTableFilters = React.memo(AddPrebuiltRulesTableFiltersComponent);

AddPrebuiltRulesTableFilters.displayName = 'AddPrebuiltRulesTableFilters';
