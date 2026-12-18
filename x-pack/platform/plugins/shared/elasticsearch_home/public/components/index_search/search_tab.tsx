/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import type { ReactNode } from 'react';
import { EuiHorizontalRule, EuiPanel, EuiSpacer } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { KbnDangerCallout } from '@kbn/ui-callout';
import { SearchRequestExample } from './search_request_example';
import type { RequestView } from './search_request_example';
import { SearchForm } from './search_form';
import { SearchResults } from './search_results';
import type { SearchOption } from './search_utils';
import { getSearchRequestBody } from './search_utils';
import { useIndexSearch } from '../../hooks/use_index_search';

const SEARCH_ERROR_TITLE = i18n.translate('xpack.elasticsearchHome.indexSearch.searchErrorTitle', {
  defaultMessage: 'The search failed',
});

interface SearchTabProps {
  index: string;
  option: SearchOption;
  queryText: string;
  onQueryTextChange: (queryText: string) => void;
  requestView: RequestView;
  onRequestViewChange: (view: RequestView) => void;
  documentCount: number;
  requestFooter?: ReactNode;
  testSubjPrefix: string;
  telemetryPrefix: string;
}

export const SearchTab = ({
  index,
  option,
  queryText,
  onQueryTextChange,
  requestView,
  onRequestViewChange,
  documentCount,
  requestFooter,
  testSubjPrefix,
  telemetryPrefix,
}: SearchTabProps): JSX.Element => {
  const { fields } = option;
  const [field, setField] = useState(fields[0]);
  const { isSearching, response, searchedField, error, runSearch } = useIndexSearch(index);

  const requestBody = getSearchRequestBody(option, field, queryText);

  return (
    <>
      <SearchForm
        fields={fields}
        field={field}
        onFieldChange={setField}
        queryText={queryText}
        onQueryTextChange={onQueryTextChange}
        isSearching={isSearching}
        onSearch={() => runSearch(requestBody, field)}
        testSubjPrefix={testSubjPrefix}
        telemetryPrefix={telemetryPrefix}
      />
      <EuiSpacer size="m" />
      <EuiPanel hasBorder hasShadow={false} paddingSize="none">
        <SearchRequestExample
          index={index}
          option={option}
          field={field}
          queryText={queryText}
          requestBody={requestBody}
          view={requestView}
          onViewChange={onRequestViewChange}
          testSubjPrefix={testSubjPrefix}
          telemetryPrefix={telemetryPrefix}
        />
        {requestFooter && (
          <>
            <EuiHorizontalRule margin="none" />
            <EuiPanel paddingSize="s" hasShadow={false} color="transparent" hasBorder={false}>
              {requestFooter}
            </EuiPanel>
          </>
        )}
        {error !== null && (
          <EuiPanel hasBorder={false} borderRadius="none" paddingSize="m">
            <KbnDangerCallout
              announceOnMount
              size="s"
              title={SEARCH_ERROR_TITLE}
              text={error}
              data-test-subj={`${testSubjPrefix}Error`}
            />
          </EuiPanel>
        )}
        {response !== null && searchedField !== undefined && (
          <SearchResults
            response={response}
            field={searchedField}
            sourceField={option.sourceFields[searchedField]}
            documentCount={documentCount}
            testSubjPrefix={testSubjPrefix}
          />
        )}
      </EuiPanel>
    </>
  );
};
