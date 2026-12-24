/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { EuiButton, EuiFlexItem, EuiSpacer, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import {
  INDEX_MANAGEMENT_LOCATOR_ID,
  type IndexManagementLocatorParams,
} from '@kbn/index-management-shared-types';
import { AddDataStep } from '../components/guided_api/add_data_step';
import type { GuidedApiMethod } from '../../common/guided_api_sample_data';
import { InstallClient } from '../components/guided_api/install_client';
import { SearchStep } from '../components/guided_api/search_step';
import { URL_PLACEHOLDER } from '../utils/code_snippets';
import { useHomeServices, useTelemetryId } from '../context';
import { useElasticsearchUrl } from '../hooks/use_elasticsearch_url';
import { useRunGuidedApiExample } from '../hooks/use_run_guided_api_example';
import { SEMANTIC_INDEX_NAME } from '../../common/guided_api_sample_data';
import { GUIDED_API_WIZARD_TITLE } from './translations';
import { WizardPage } from './wizard_page';
import type { WizardDocumentationEntry, WizardStep } from './wizard_page';

const WIZARD_ID = 'guidedApi';

const GUIDED_API_DOCUMENTATION: readonly WizardDocumentationEntry[] = [
  {
    id: 'elasticsearchHomeGuidedApiDocsSemanticText',
    title: i18n.translate('xpack.elasticsearchHome.guidedApiWizard.docs.semanticTextTitle', {
      defaultMessage: 'Set up and configure semantic_text fields',
    }),
    description: i18n.translate(
      'xpack.elasticsearchHome.guidedApiWizard.docs.semanticTextDescription',
      {
        defaultMessage:
          'The semantic_text field type automatically generates embeddings using built-in Jina models. No additional configuration or external inference services required.',
      }
    ),
    href: (links) => links.enterpriseSearch.semanticTextFieldSetupConfiguration,
  },
  {
    id: 'elasticsearchHomeGuidedApiDocsIngest',
    title: i18n.translate('xpack.elasticsearchHome.guidedApiWizard.docs.ingestTitle', {
      defaultMessage: 'Ingest for search use cases',
    }),
    description: i18n.translate('xpack.elasticsearchHome.guidedApiWizard.docs.ingestDescription', {
      defaultMessage:
        'Your choice of ingestion method depends on where your content lives and how you need to access it. Explore the methods for ingesting data into Elasticsearch.',
    }),
    href: (links) => links.serverlessSearch.gettingStartedIngest,
  },
];

export const GuidedApiWizard = () => {
  const { share } = useHomeServices();
  const getTelemetryId = useTelemetryId();
  const { url } = useElasticsearchUrl();
  const elasticsearchUrl = url ?? URL_PLACEHOLDER;
  const [method, setMethod] = useState<GuidedApiMethod>('generate');
  const {
    mutate: runExample,
    isLoading: isRunning,
    isSuccess: hasIngested,
  } = useRunGuidedApiExample();
  const canRunExample = method === 'generate';
  const addDataStatus = hasIngested ? 'complete' : 'current';
  const searchStatus = hasIngested ? 'current' : 'incomplete';
  const pageTelemetryPrefix = getTelemetryId(WIZARD_ID);

  const steps: WizardStep[] = [
    {
      title: i18n.translate('xpack.elasticsearchHome.guidedApiWizard.addDataTitle', {
        defaultMessage: 'Add data',
      }),
      status: canRunExample ? addDataStatus : undefined,
      children: (
        <AddDataStep
          method={method}
          onMethodChange={setMethod}
          elasticsearchUrl={elasticsearchUrl}
          isRunning={isRunning}
          hasIngested={hasIngested}
          onRun={() => runExample()}
          telemetryPrefix={pageTelemetryPrefix}
        />
      ),
    },
    {
      title: i18n.translate('xpack.elasticsearchHome.guidedApiWizard.searchTitle', {
        defaultMessage: 'Search your data',
      }),
      status: canRunExample ? searchStatus : undefined,
      children: (
        <SearchStep
          method={method}
          hasIngested={hasIngested}
          elasticsearchUrl={elasticsearchUrl}
          telemetryPrefix={pageTelemetryPrefix}
        />
      ),
    },
  ];

  return (
    <WizardPage
      wizardId={WIZARD_ID}
      title={GUIDED_API_WIZARD_TITLE}
      intro={
        <>
          <EuiText color="subdued" grow={false}>
            <p>
              {i18n.translate('xpack.elasticsearchHome.guidedApiWizard.pageDescription', {
                defaultMessage:
                  'Start learning the Elasticsearch API by setting up an index and ingesting content. Then search using the strategies that make sense for your data.',
              })}
            </p>
          </EuiText>
          <EuiSpacer size="l" />
          <InstallClient telemetryPrefix={pageTelemetryPrefix} />
        </>
      }
      steps={steps}
      documentation={GUIDED_API_DOCUMENTATION}
      footerActions={
        canRunExample &&
        hasIngested && (
          <EuiFlexItem grow={false}>
            <EuiButton
              fill
              onClick={() =>
                share.url.locators
                  .get<IndexManagementLocatorParams>(INDEX_MANAGEMENT_LOCATOR_ID)
                  ?.navigate({ page: 'index_details', indexName: SEMANTIC_INDEX_NAME })
              }
              data-test-subj="elasticsearchHomeGuidedApiViewIndexButton"
              data-telemetry-id={`${pageTelemetryPrefix}-viewIndex`}
            >
              {i18n.translate('xpack.elasticsearchHome.guidedApiWizard.viewIndexButtonLabel', {
                defaultMessage: 'View index',
              })}
            </EuiButton>
          </EuiFlexItem>
        )
      }
    />
  );
};
