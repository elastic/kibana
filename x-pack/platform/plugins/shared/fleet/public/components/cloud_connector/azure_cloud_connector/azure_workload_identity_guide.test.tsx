/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';

import { AzureWorkloadIdentityGuide } from './azure_workload_identity_guide';

const values = {
  issuer: 'https://workload-identity-issuer.us-east-1.aws.svc.elastic.cloud/orgs/10',
  subject: 'project:fe9c342b06c74eda8afb679e0b3d22d8',
  audience: 'api://AzureADTokenExchange',
};

describe('AzureWorkloadIdentityGuide', () => {
  it('tells the user to copy only the tenant ID and the client ID', () => {
    render(
      <I18nProvider>
        <AzureWorkloadIdentityGuide values={values} />
      </I18nProvider>
    );

    expect(screen.getByText('TenantId')).toBeInTheDocument();
    expect(screen.getByText('ClientId')).toBeInTheDocument();
    expect(screen.queryByText(/Elastic Cloud Connector ID/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Elastic Stack ID/)).not.toBeInTheDocument();
  });

  it('shows the federated credential values', () => {
    render(
      <I18nProvider>
        <AzureWorkloadIdentityGuide values={values} />
      </I18nProvider>
    );

    const codeBlocks = screen.getAllByRole('code').map((code) => code.textContent);
    expect(codeBlocks).toEqual([values.issuer, values.subject, values.audience]);
  });

  it('hides the manual setup when the values are unknown', () => {
    render(
      <I18nProvider>
        <AzureWorkloadIdentityGuide />
      </I18nProvider>
    );

    expect(screen.queryByText('Set up without the template')).not.toBeInTheDocument();
    expect(screen.queryAllByRole('code')).toHaveLength(0);
  });
});
