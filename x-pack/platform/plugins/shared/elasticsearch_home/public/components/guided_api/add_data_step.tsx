/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiButton,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSpacer,
  EuiTab,
  EuiTabs,
  EuiText,
} from '@elastic/eui';
import { openWiredConnectionDetails } from '@kbn/cloud/connection_details';
import { i18n } from '@kbn/i18n';
import { useTelemetryId } from '../../context';
import {
  GENERATE_EMBEDDINGS_API,
  GENERATE_EMBEDDINGS_INGEST_CODE,
} from '../../code_examples/guided_api/generate';
import {
  STORE_EMBEDDINGS_API,
  STORE_EMBEDDINGS_INGEST_CODE,
} from '../../code_examples/guided_api/store';
import type { GuidedApiMethod } from '../../../common/guided_api_sample_data';
import type { Language } from '../../code_examples/languages';
import { GuidedApiRequestExample } from './guided_api_request_example';
import { HelpPills } from './help_pills';

interface MethodContent {
  id: GuidedApiMethod;
  label: string;
  description: string;
  code: Record<Language, string>;
  api: string;
}

interface AddDataStepProps {
  method: GuidedApiMethod;
  onMethodChange: (method: GuidedApiMethod) => void;
  elasticsearchUrl: string;
  isRunning: boolean;
  hasIngested: boolean;
  onRun: () => void;
}

export const AddDataStep = ({
  method,
  onMethodChange,
  elasticsearchUrl,
  isRunning,
  hasIngested,
  onRun,
}: AddDataStepProps) => {
  const getTelemetryId = useTelemetryId();
  const methods: MethodContent[] = [
    {
      id: 'generate',
      label: i18n.translate('xpack.elasticsearchHome.guidedApiWizard.generateEmbeddingsTabLabel', {
        defaultMessage: 'Generate embeddings',
      }),
      description: i18n.translate(
        'xpack.elasticsearchHome.guidedApiWizard.generateEmbeddingsDescription',
        {
          defaultMessage:
            'Use the semantic_text field type and automatically generate embeddings from your content.',
        }
      ),
      code: GENERATE_EMBEDDINGS_INGEST_CODE,
      api: GENERATE_EMBEDDINGS_API,
    },
    {
      id: 'store',
      label: i18n.translate('xpack.elasticsearchHome.guidedApiWizard.storeEmbeddingsTabLabel', {
        defaultMessage: 'Store embeddings',
      }),
      description: i18n.translate(
        'xpack.elasticsearchHome.guidedApiWizard.storeEmbeddingsDescription',
        {
          defaultMessage:
            'Store embeddings you have already computed in a dense_vector field, alongside the text they describe.',
        }
      ),
      code: STORE_EMBEDDINGS_INGEST_CODE,
      api: STORE_EMBEDDINGS_API,
    },
  ];
  const selected = methods.find((item) => item.id === method) ?? methods[0];

  return (
    <>
      <EuiText size="s">
        <p>
          {i18n.translate('xpack.elasticsearchHome.guidedApiWizard.addDataDescription', {
            defaultMessage:
              'Choose how to add vectors, then your data, and review the index. Running the request creates it and loads your data in one go.',
          })}
        </p>
      </EuiText>
      <EuiSpacer size="m" />
      <HelpPills />
      <EuiSpacer size="m" />
      <EuiTabs size="l">
        {methods.map((item) => (
          <EuiTab
            key={item.id}
            isSelected={item.id === method}
            onClick={() => onMethodChange(item.id)}
            data-test-subj={`elasticsearchHomeGuidedApiMethodTab-${item.id}`}
            data-telemetry-id={getTelemetryId(`guidedApi-method-${item.id}`)}
          >
            {item.label}
          </EuiTab>
        ))}
      </EuiTabs>
      <EuiSpacer size="m" />
      <GuidedApiRequestExample
        description={selected.description}
        code={selected.code}
        api={selected.api}
        elasticsearchUrl={elasticsearchUrl}
        footer={
          <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
            {method === 'generate' && (
              <EuiFlexItem grow={false}>
                <EuiButton
                  fill
                  iconType={hasIngested ? 'check' : 'play'}
                  isLoading={isRunning}
                  isDisabled={hasIngested}
                  onClick={onRun}
                  data-test-subj="elasticsearchHomeGuidedApiRunButton"
                  data-telemetry-id={getTelemetryId('guidedApi-run')}
                >
                  {hasIngested
                    ? i18n.translate(
                        'xpack.elasticsearchHome.guidedApiWizard.dataLoadedButtonLabel',
                        {
                          defaultMessage: 'Data loaded',
                        }
                      )
                    : i18n.translate('xpack.elasticsearchHome.guidedApiWizard.runButtonLabel', {
                        defaultMessage: 'Run',
                      })}
                </EuiButton>
              </EuiFlexItem>
            )}
            <EuiFlexItem grow={false}>
              <EuiButton
                color="text"
                iconType="key"
                onClick={() =>
                  openWiredConnectionDetails({ props: { options: { defaultTabId: 'apiKeys' } } })
                }
                data-test-subj="elasticsearchHomeGuidedApiCreateApiKeyButton"
                data-telemetry-id={getTelemetryId('guidedApi-createApiKey')}
              >
                {i18n.translate('xpack.elasticsearchHome.home.connectionDetails.generateApiKey', {
                  defaultMessage: 'Generate API key',
                })}
              </EuiButton>
            </EuiFlexItem>
          </EuiFlexGroup>
        }
      />
    </>
  );
};
