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
  'xpack.elasticsearchHome.indexSearch.resultsViewLegend',
  { defaultMessage: 'Results view' }
);

const RESULTS_VIEW_OPTIONS = [
  {
    id: 'results',
    label: i18n.translate('xpack.elasticsearchHome.indexSearch.resultsLabel', {
      defaultMessage: 'Results',
    }),
    testSubjSuffix: 'ResultsViewButton',
  },
  {
    id: 'json',
    label: i18n.translate('xpack.elasticsearchHome.indexSearch.jsonViewLabel', {
      defaultMessage: 'JSON',
    }),
    testSubjSuffix: 'JsonViewButton',
  },
];

const DOCUMENT_COLUMN = i18n.translate('xpack.elasticsearchHome.indexSearch.documentColumnLabel', {
  defaultMessage: 'Document',
});

const NO_RESULTS = i18n.translate('xpack.elasticsearchHome.indexSearch.noResults', {
  defaultMessage: 'No documents matched your query.',
});

interface SearchResultsProps {
  response: estypes.SearchResponse;
  field: string;
  sourceField?: string;
  documentCount: number;
  testSubjPrefix: string;
}

export const SearchResults = ({
  response,
  field,
  sourceField,
  documentCount,
  testSubjPrefix,
}: SearchResultsProps): JSX.Element => {
  const [view, setView] = useState('results');
  const hits = response.hits.hits;

  return (
    <div data-test-subj={`${testSubjPrefix}Results`}>
      <EuiPanel hasBorder={false} borderRadius="none" color="subdued" paddingSize="s">
        <EuiFlexGroup justifyContent="spaceBetween" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiButtonGroup
              legend={RESULTS_VIEW_LEGEND}
              variant="selection"
              idSelected={view}
              onChange={setView}
            >
              {RESULTS_VIEW_OPTIONS.map(({ id, label, testSubjSuffix }) => (
                <EuiButton key={id} id={id} data-test-subj={`${testSubjPrefix}${testSubjSuffix}`}>
                  {label}
                </EuiButton>
              ))}
            </EuiButtonGroup>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiText size="xs" color="subdued">
              {i18n.translate('xpack.elasticsearchHome.indexSearch.resultsSummary', {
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
          data-test-subj={`${testSubjPrefix}JsonResponse`}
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
                  testSubjPrefix={testSubjPrefix}
                />
              ))}
            </ol>
          )}
        </>
      )}
    </div>
  );
};
