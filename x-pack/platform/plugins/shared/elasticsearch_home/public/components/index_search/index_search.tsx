/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { EuiSpacer, EuiTab, EuiTabs, EuiText } from '@elastic/eui';
import type { FileUploadResults } from '@kbn/file-upload-common';
import { i18n } from '@kbn/i18n';
import { KbnWarningCallout } from '@kbn/ui-callout';
import type { RequestView } from './search_request_example';
import { SearchTab } from './search_tab';
import type { SearchType } from './search_utils';
import { getSearchOptions } from './search_utils';

interface IndexSearchProps {
  index: string;
  mappings: FileUploadResults['mappings'];
  pipelines?: FileUploadResults['pipelines'];
  documentCount: number;
  requestFooter?: ReactNode;
  testSubjPrefix: string;
  telemetryPrefix: string;
}

const DESCRIPTION = i18n.translate('xpack.elasticsearchHome.indexSearch.description', {
  defaultMessage: 'Run a query against your index and check the ranked results.',
});

const NO_SEARCHABLE_FIELDS = i18n.translate(
  'xpack.elasticsearchHome.indexSearch.noSearchableFields',
  { defaultMessage: 'This index has no fields to run a search against.' }
);

const SEARCH_TYPE_LABELS: Record<SearchType, string> = {
  fullText: i18n.translate('xpack.elasticsearchHome.indexSearch.fullTextTabLabel', {
    defaultMessage: 'Full text',
  }),
  semantic: i18n.translate('xpack.elasticsearchHome.indexSearch.semanticTabLabel', {
    defaultMessage: 'Semantic',
  }),
  hybrid: i18n.translate('xpack.elasticsearchHome.indexSearch.hybridTabLabel', {
    defaultMessage: 'Hybrid',
  }),
  exactMatch: i18n.translate('xpack.elasticsearchHome.indexSearch.exactMatchTabLabel', {
    defaultMessage: 'Exact match',
  }),
};

export const IndexSearch = ({
  index,
  mappings,
  pipelines,
  documentCount,
  requestFooter,
  testSubjPrefix,
  telemetryPrefix,
}: IndexSearchProps): JSX.Element => {
  const searchOptions = useMemo(() => getSearchOptions(mappings, pipelines), [mappings, pipelines]);
  const [selectedType, setSelectedType] = useState<SearchType | undefined>(searchOptions[0]?.type);
  const [queryText, setQueryText] = useState('');
  const [requestView, setRequestView] = useState<RequestView>('api');

  const selectedOption = searchOptions.find(({ type }) => type === selectedType);

  if (selectedOption === undefined) {
    return (
      <KbnWarningCallout
        announceOnMount={false}
        size="s"
        title={NO_SEARCHABLE_FIELDS}
        data-test-subj={`${testSubjPrefix}NoFields`}
      />
    );
  }

  return (
    <div data-test-subj={testSubjPrefix}>
      <EuiText size="s" color="subdued">
        <p>{DESCRIPTION}</p>
      </EuiText>
      <EuiSpacer size="m" />
      <EuiTabs size="s">
        {searchOptions.map(({ type }) => (
          <EuiTab
            key={type}
            isSelected={type === selectedType}
            onClick={() => setSelectedType(type)}
            data-test-subj={`${testSubjPrefix}Tab-${type}`}
          >
            {SEARCH_TYPE_LABELS[type]}
          </EuiTab>
        ))}
      </EuiTabs>
      <EuiSpacer size="m" />
      <SearchTab
        key={selectedOption.type}
        index={index}
        option={selectedOption}
        queryText={queryText}
        onQueryTextChange={setQueryText}
        requestView={requestView}
        onRequestViewChange={setRequestView}
        documentCount={documentCount}
        requestFooter={requestFooter}
        testSubjPrefix={testSubjPrefix}
        telemetryPrefix={telemetryPrefix}
      />
    </div>
  );
};
