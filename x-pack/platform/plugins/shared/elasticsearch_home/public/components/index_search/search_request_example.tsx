/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { omit } from 'lodash';
import { getSearchCodeSnippet } from '../../code_examples/search';
import { URL_PLACEHOLDER } from '../../utils/code_snippets';
import { useElasticsearchUrl } from '../../hooks/use_elasticsearch_url';
import { RequestExample } from '../request_example';
import type { RequestView } from '../request_example';
import type { SearchOption, SearchRequestBody } from './search_utils';

export type { RequestView } from '../request_example';

interface SearchRequestExampleProps {
  index: string;
  option: SearchOption;
  field: string;
  queryText: string;
  requestBody: SearchRequestBody;
  view: RequestView;
  onViewChange: (view: RequestView) => void;
  testSubjPrefix: string;
  telemetryPrefix: string;
}

export const SearchRequestExample = ({
  index,
  option,
  field,
  queryText,
  requestBody,
  view,
  onViewChange,
  testSubjPrefix,
  telemetryPrefix,
}: SearchRequestExampleProps): JSX.Element => {
  const { url } = useElasticsearchUrl();

  return (
    <RequestExample
      apiExample={`POST /${index}/_search\n${JSON.stringify(omit(requestBody, 'size'), null, 2)}`}
      getCodeExample={(language) =>
        getSearchCodeSnippet(language, {
          elasticsearchUrl: url ?? URL_PLACEHOLDER,
          index,
          option,
          field,
          queryText,
        })
      }
      view={view}
      onViewChange={onViewChange}
      testSubjPrefix={testSubjPrefix}
      telemetryPrefix={telemetryPrefix}
    />
  );
};
