/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { ReactNode } from 'react';
import {
  EuiButton,
  EuiCode,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSpacer,
  EuiTab,
  EuiTabs,
  EuiText,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { useTelemetryId } from '../../context';
import { useHasEisEndpoint } from '../../hooks/use_has_eis_endpoint';
import { ApiKeySplitButton } from '../api_key_split_button';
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
  description: ReactNode;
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
  const { hasEisEndpoint, isLoading } = useHasEisEndpoint();
  const showMlNodeNote = !isLoading && !hasEisEndpoint;
  const mlNodeNote = i18n.translate('xpack.elasticsearchHome.guidedApiWizard.mlNodeNote', {
    defaultMessage:
      "We will spin up a ML node to run inference on. It'll take some time, and the first request might time out.",
  });
  const methods: MethodContent[] = [
    {
      id: 'generate',
      label: i18n.translate('xpack.elasticsearchHome.guidedApiWizard.generateEmbeddingsTabLabel', {
        defaultMessage: 'Generate embeddings',
      }),
      description: (
        <>
          <FormattedMessage
            id="xpack.elasticsearchHome.guidedApiWizard.generateEmbeddingsDescription"
            defaultMessage="Use the {fieldType} field type and automatically generate embeddings from your content."
            values={{ fieldType: <EuiCode>semantic_text</EuiCode> }}
          />
          {showMlNodeNote && ` ${mlNodeNote}`}
        </>
      ),
      code: GENERATE_EMBEDDINGS_INGEST_CODE,
      api: GENERATE_EMBEDDINGS_API,
    },
    {
      id: 'store',
      label: i18n.translate('xpack.elasticsearchHome.guidedApiWizard.storeEmbeddingsTabLabel', {
        defaultMessage: 'Store embeddings',
      }),
      description: (
        <FormattedMessage
          id="xpack.elasticsearchHome.guidedApiWizard.storeEmbeddingsDescription"
          defaultMessage="Store embeddings you have already computed in a {fieldType} field, alongside the text they describe."
          values={{ fieldType: <EuiCode>dense_vector</EuiCode> }}
        />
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
        testSubjPrefix="elasticsearchHomeGuidedApiAddData"
        telemetryPrefix="guidedApi-addData"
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
              <ApiKeySplitButton telemetryPrefix={getTelemetryId('guidedApi')} />
            </EuiFlexItem>
          </EuiFlexGroup>
        }
      />
    </>
  );
};
