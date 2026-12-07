/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiButton,
  EuiButtonGroup,
  EuiCodeBlock,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiPanel,
  EuiText,
} from '@elastic/eui';
import type { estypes } from '@elastic/elasticsearch';
import { i18n } from '@kbn/i18n';
import { SearchResultHit } from './search_result_hit';

const RESULTS_VIEW_LEGEND = i18n.translate(
  'xpack.elasticsearchHome.uploadFileSearch.resultsViewLegend',
  { defaultMessage: 'Results view' }
);

const RESULTS_VIEW_OPTIONS = [
  {
    id: 'results',
    label: i18n.translate('xpack.elasticsearchHome.uploadFileSearch.resultsLabel', {
      defaultMessage: 'Results',
    }),
    'data-test-subj': 'elasticsearchHomeUploadFileSearchResultsViewButton',
  },
  {
    id: 'json',
    label: i18n.translate('xpack.elasticsearchHome.uploadFileSearch.jsonViewLabel', {
      defaultMessage: 'JSON',
    }),
    'data-test-subj': 'elasticsearchHomeUploadFileSearchJsonViewButton',
  },
];

const DOCUMENT_COLUMN = i18n.translate(
  'xpack.elasticsearchHome.uploadFileSearch.documentColumnLabel',
  { defaultMessage: 'Document' }
);

const NO_RESULTS = i18n.translate('xpack.elasticsearchHome.uploadFileSearch.noResults', {
  defaultMessage: 'No documents matched your query.',
});

interface SearchResultsProps {
  response: estypes.SearchResponse;
  field: string;
  sourceField?: string;
  documentCount: number;
}

export const SearchResults = ({
  response,
  field,
  sourceField,
  documentCount,
}: SearchResultsProps): JSX.Element => {
  const [view, setView] = useState('results');
  const hits = response.hits.hits;

  return (
    <div data-test-subj="elasticsearchHomeUploadFileSearchResults">
      <EuiPanel hasBorder={false} borderRadius="none" color="subdued" paddingSize="s">
        <EuiFlexGroup justifyContent="spaceBetween" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiButtonGroup
              legend={RESULTS_VIEW_LEGEND}
              variant="selection"
              idSelected={view}
              onChange={setView}
            >
              {RESULTS_VIEW_OPTIONS.map(({ id, label, 'data-test-subj': dataTestSubj }) => (
                <EuiButton key={id} id={id} data-test-subj={dataTestSubj}>
                  {label}
                </EuiButton>
              ))}
            </EuiButtonGroup>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiText size="xs" color="subdued">
              {i18n.translate('xpack.elasticsearchHome.uploadFileSearch.resultsSummary', {
                defaultMessage:
                  '{documentCount, plural, one {# document} other {# documents}} searched · Top {hitCount} by _score · {took} ms',
                values: { documentCount, hitCount: hits.length, took: response.took },
              })}
            </EuiText>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiPanel>
      {view === 'json' ? (
        <EuiCodeBlock
          language="json"
          lineNumbers
          transparentBackground
          paddingSize="m"
          overflowHeight={400}
          data-test-subj="elasticsearchHomeUploadFileSearchJsonResponse"
        >
          {JSON.stringify(response, null, 2)}
        </EuiCodeBlock>
      ) : (
        <>
          <EuiPanel hasBorder={false} borderRadius="none" paddingSize="s">
            <EuiFlexGroup justifyContent="spaceBetween" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiText size="xs" color="subdued">
                  {DOCUMENT_COLUMN}
                </EuiText>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiText size="xs" color="subdued">
                  {'_score'}
                </EuiText>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiPanel>
          {hits.length === 0 ? (
            <>
              <EuiHorizontalRule margin="none" />
              <EuiPanel hasBorder={false} borderRadius="none" paddingSize="m">
                <EuiText size="s" color="subdued" textAlign="center">
                  <p>{NO_RESULTS}</p>
                </EuiText>
              </EuiPanel>
            </>
          ) : (
            <ol>
              {hits.map((hit, position) => (
                <SearchResultHit
                  key={hit._id ?? position}
                  hit={hit}
                  position={position}
                  field={field}
                  sourceField={sourceField}
                />
              ))}
            </ol>
          )}
        </>
      )}
    </div>
  );
};
