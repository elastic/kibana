/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { i18n } from '@kbn/i18n';
import { GUIDED_API_SAMPLE_DATA } from '../../../common/guided_api_sample_data';
import type { GuidedApiMethod } from '../../../common/guided_api_sample_data';
import {
  STORE_EMBEDDINGS_SEARCH_API,
  STORE_EMBEDDINGS_SEARCH_CODE,
} from '../../code_examples/guided_api/store';
import { WizardStepPlaceholder } from '../../wizards/wizard_step_placeholder';
import { IndexSearch } from '../index_search/index_search';
import { GuidedApiRequestExample } from './guided_api_request_example';

interface SearchStepProps {
  method: GuidedApiMethod;
  hasIngested: boolean;
  elasticsearchUrl: string;
  telemetryPrefix: string;
}

export const SearchStep = ({
  method,
  hasIngested,
  elasticsearchUrl,
  telemetryPrefix,
}: SearchStepProps) => {
  if (method === 'store') {
    return (
      <GuidedApiRequestExample
        description={i18n.translate(
          'xpack.elasticsearchHome.guidedApiWizard.storeEmbeddingsSearchDescription',
          {
            defaultMessage:
              'Find the documents whose embeddings are closest to a query vector. Generate the query vector with the same model you used for your documents.',
          }
        )}
        code={STORE_EMBEDDINGS_SEARCH_CODE}
        api={STORE_EMBEDDINGS_SEARCH_API}
        elasticsearchUrl={elasticsearchUrl}
        testSubjPrefix="elasticsearchHomeGuidedApiSearch"
        telemetryPrefix={`${telemetryPrefix}-search`}
      />
    );
  }

  if (!hasIngested) {
    return (
      <WizardStepPlaceholder
        message={i18n.translate(
          'xpack.elasticsearchHome.guidedApiWizard.searchPlaceholderDescription',
          { defaultMessage: 'Finish ingesting data to see your search options' }
        )}
        data-test-subj="elasticsearchHomeGuidedApiSearchPlaceholder"
      />
    );
  }

  const { indexName, mappings } = GUIDED_API_SAMPLE_DATA.generate;
  return (
    <IndexSearch
      index={indexName}
      mappings={mappings}
      testSubjPrefix="elasticsearchHomeGuidedApiSearch"
      telemetryPrefix={`${telemetryPrefix}-search`}
    />
  );
};
