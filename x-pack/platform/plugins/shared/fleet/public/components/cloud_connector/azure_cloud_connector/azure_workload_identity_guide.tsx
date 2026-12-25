/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiCodeBlock, EuiSpacer, EuiText, EuiTitle } from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';

import type { AzureWorkloadIdentityFederationValues } from '../utils';

export interface AzureWorkloadIdentityGuideProps {
  values?: AzureWorkloadIdentityFederationValues;
}

const FederatedCredentialValue: React.FC<{ label: React.ReactNode; value: string }> = ({
  label,
  value,
}) => (
  <>
    <EuiText size="s">
      <strong>{label}</strong>
    </EuiText>
    <EuiSpacer size="xs" />
    <EuiCodeBlock isCopyable paddingSize="s" fontSize="m">
      {value}
    </EuiCodeBlock>
    <EuiSpacer size="s" />
  </>
);

export const AzureWorkloadIdentityGuide: React.FC<AzureWorkloadIdentityGuideProps> = ({
  values,
}) => (
  <div>
    <EuiText size="s" color="subdued">
      <ol>
        <li>
          <FormattedMessage
            id="xpack.fleet.cloudConnector.azure.wiiGuide.steps.deploy"
            defaultMessage="Click {deployButton}, below, and log in to Azure."
            values={{ deployButton: <strong>{'Deploy to Azure'}</strong> }}
          />
        </li>
        <li>
          <FormattedMessage
            id="xpack.fleet.cloudConnector.azure.wiiGuide.steps.create"
            defaultMessage="Select the subscription, the resource group, and the region. Click {reviewButton}, then {createButton}."
            values={{
              reviewButton: <strong>{'Review + create'}</strong>,
              createButton: <strong>{'Create'}</strong>,
            }}
          />
        </li>
        <li>
          <FormattedMessage
            id="xpack.fleet.cloudConnector.azure.wiiGuide.steps.outputs"
            defaultMessage="When the deployment is complete, open the {outputs} tab. Copy {tenantId} and {clientId} into the fields below."
            values={{
              outputs: <strong>{'Outputs'}</strong>,
              tenantId: <strong>{'TenantId'}</strong>,
              clientId: <strong>{'ClientId'}</strong>,
            }}
          />
        </li>
      </ol>
    </EuiText>
    {values && (
      <>
        <EuiSpacer size="m" />
        <EuiTitle size="xxs">
          <h4>
            <FormattedMessage
              id="xpack.fleet.cloudConnector.azure.wiiGuide.manual.title"
              defaultMessage="Set up without the template"
            />
          </h4>
        </EuiTitle>
        <EuiSpacer size="xs" />
        <EuiText size="s" color="subdued">
          <FormattedMessage
            id="xpack.fleet.cloudConnector.azure.wiiGuide.manual.description"
            defaultMessage="To create the identity in a different way, for example with Terraform, add a federated credential to a user-assigned managed identity with these values. Then give the identity the roles that the integration needs."
          />
        </EuiText>
        <EuiSpacer size="s" />
        <FederatedCredentialValue
          label={
            <FormattedMessage
              id="xpack.fleet.cloudConnector.azure.wiiGuide.manual.issuer"
              defaultMessage="Issuer"
            />
          }
          value={values.issuer}
        />
        <FederatedCredentialValue
          label={
            <FormattedMessage
              id="xpack.fleet.cloudConnector.azure.wiiGuide.manual.subject"
              defaultMessage="Subject identifier"
            />
          }
          value={values.subject}
        />
        <FederatedCredentialValue
          label={
            <FormattedMessage
              id="xpack.fleet.cloudConnector.azure.wiiGuide.manual.audience"
              defaultMessage="Audience"
            />
          }
          value={values.audience}
        />
      </>
    )}
  </div>
);
