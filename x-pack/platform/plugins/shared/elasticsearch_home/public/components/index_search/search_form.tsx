/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { FormEvent } from 'react';
import {
  EuiButton,
  EuiFieldSearch,
  EuiFlexGroup,
  EuiFlexItem,
  EuiForm,
  EuiSelect,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useTelemetryId } from '../../context';

const SEARCH_PLACEHOLDER = i18n.translate('xpack.elasticsearchHome.indexSearch.searchPlaceholder', {
  defaultMessage: 'Search your data',
});

const SEARCH_BUTTON_LABEL = i18n.translate(
  'xpack.elasticsearchHome.indexSearch.searchButtonLabel',
  { defaultMessage: 'Search' }
);

const FIELD_SELECT_LABEL = i18n.translate('xpack.elasticsearchHome.indexSearch.fieldSelectLabel', {
  defaultMessage: 'Field to search',
});

interface SearchFormProps {
  fields: string[];
  field: string;
  onFieldChange: (field: string) => void;
  queryText: string;
  onQueryTextChange: (queryText: string) => void;
  isSearching: boolean;
  onSearch: () => void;
  testSubjPrefix: string;
  telemetryPrefix: string;
}

export const SearchForm = ({
  fields,
  field,
  onFieldChange,
  queryText,
  onQueryTextChange,
  isSearching,
  onSearch,
  testSubjPrefix,
  telemetryPrefix,
}: SearchFormProps): JSX.Element => {
  const getTelemetryId = useTelemetryId();
  const isQueryEmpty = queryText.trim() === '';

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isQueryEmpty) {
      return;
    }
    onSearch();
  };

  return (
    <EuiForm component="form" onSubmit={onSubmit}>
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
        {fields.length > 1 && (
          <EuiFlexItem grow={false}>
            <EuiSelect
              aria-label={FIELD_SELECT_LABEL}
              options={fields.map((value) => ({ value, text: value }))}
              value={field}
              onChange={(event) => onFieldChange(event.target.value)}
              data-test-subj={`${testSubjPrefix}Field`}
            />
          </EuiFlexItem>
        )}
        <EuiFlexItem>
          <EuiFieldSearch
            fullWidth
            isClearable
            placeholder={SEARCH_PLACEHOLDER}
            aria-label={SEARCH_PLACEHOLDER}
            value={queryText}
            onChange={(event) => onQueryTextChange(event.target.value)}
            data-test-subj={`${testSubjPrefix}Input`}
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButton
            fill
            type="submit"
            iconType="magnify"
            isLoading={isSearching}
            isDisabled={isQueryEmpty}
            data-test-subj={`${testSubjPrefix}Button`}
            data-telemetry-id={getTelemetryId(telemetryPrefix)}
          >
            {SEARCH_BUTTON_LABEL}
          </EuiButton>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiForm>
  );
};
