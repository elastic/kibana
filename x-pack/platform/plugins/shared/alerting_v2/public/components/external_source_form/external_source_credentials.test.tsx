/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { CoreStart } from '@kbn/core-di-browser';
import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import { createDiTestWrapper } from '../../test_utils/di_test_wrapper';
import { ExternalSourceCredentials } from './external_source_credentials';

const PUBLIC_BASE_URL = 'https://kibana.example.com';

const renderCredentials = ({
  publicBaseUrl = PUBLIC_BASE_URL,
  ingestToken,
  isGeneratingToken = false,
  withIngestToken = true,
}: {
  publicBaseUrl?: string;
  ingestToken?: string;
  isGeneratingToken?: boolean;
  withIngestToken?: boolean;
} = {}) => {
  const onGenerateToken = jest.fn();
  const http = httpServiceMock.createStartContract({ publicBaseUrl });
  const { Wrapper } = createDiTestWrapper((container) => {
    container.bind(CoreStart('http')).toConstantValue(http);
  });

  render(
    <ExternalSourceCredentials
      type="datadog"
      connectorId="connector-1"
      ingestToken={
        withIngestToken
          ? { value: ingestToken, isGenerating: isGeneratingToken, onGenerate: onGenerateToken }
          : undefined
      }
    />,
    { wrapper: Wrapper }
  );

  return { onGenerateToken };
};

describe('ExternalSourceCredentials', () => {
  it('shows the source and the webhook URL on the configured public base URL', () => {
    renderCredentials({ ingestToken: 'secret-token' });

    expect(screen.getByRole('heading', { name: 'Datadog' })).toBeInTheDocument();
    expect(screen.getByTestId('externalSourceWebhookUrl')).toHaveValue(
      `${PUBLIC_BASE_URL}/api/actions/events/.datadog/connector-1`
    );
    expect(screen.queryByTestId('externalSourcePublicBaseUrlWarning')).not.toBeInTheDocument();
  });

  it('warns that the URL lacks the Kibana host and shows a relative path', () => {
    renderCredentials({ publicBaseUrl: '', ingestToken: 'secret-token' });

    expect(screen.getByTestId('externalSourcePublicBaseUrlWarning')).toHaveTextContent(
      'This webhook URL is missing the Kibana host'
    );
    expect(screen.getByTestId('externalSourceWebhookUrl')).toHaveValue(
      '/api/actions/events/.datadog/connector-1'
    );
  });

  it('shows the ingest token once, with a prompt to copy it', () => {
    renderCredentials({ ingestToken: 'secret-token' });

    expect(screen.getByTestId('externalSourceIngestToken')).toHaveValue('secret-token');
    expect(screen.getByTestId('externalSourceTokenCopyNow')).toHaveTextContent(
      "Copy your ingest token now. You won't be able to see it again."
    );
    expect(screen.queryByTestId('externalSourceTokenMissing')).not.toBeInTheDocument();
  });

  it('labels and describes the webhook URL and ingest token fields', () => {
    renderCredentials({ ingestToken: 'secret-token' });

    const webhookUrl = screen.getByTestId('externalSourceWebhookUrl');
    expect(screen.getByLabelText('Webhook URL')).toBe(webhookUrl);
    expect(webhookUrl).toHaveAccessibleDescription('POST JSON to this URL.');

    const ingestToken = screen.getByTestId('externalSourceIngestToken');
    expect(screen.getByLabelText('Ingest token')).toBe(ingestToken);
    expect(ingestToken).toHaveAccessibleDescription(
      'Authenticate with Authorization: Bearer <token> or the token query parameter.'
    );
  });

  it('offers a copy button for each field', () => {
    renderCredentials({ ingestToken: 'secret-token' });

    expect(screen.getByRole('button', { name: 'Copy webhook URL' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy ingest token' })).toBeInTheDocument();
  });

  it('shows progress, and no missing-token warning, while the token is generated', () => {
    renderCredentials({ isGeneratingToken: true });

    expect(screen.getByTestId('externalSourceTokenLoading')).toBeInTheDocument();
    expect(screen.queryByTestId('externalSourceTokenMissing')).not.toBeInTheDocument();
    expect(screen.queryByTestId('externalSourceIngestToken')).not.toBeInTheDocument();
    expect(screen.queryByTestId('externalSourceTokenCopyNow')).not.toBeInTheDocument();
  });

  it('offers to generate the token when there is none and nothing is in flight', async () => {
    const user = userEvent.setup();
    const { onGenerateToken } = renderCredentials();

    expect(screen.getByTestId('externalSourceTokenMissing')).toHaveTextContent(
      'No ingest token yet'
    );
    expect(screen.queryByTestId('externalSourceIngestToken')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('externalSourceGenerateToken'));

    expect(onGenerateToken).toHaveBeenCalledTimes(1);
  });

  it('shows only the webhook URL when the ingest token section is omitted', () => {
    renderCredentials({ withIngestToken: false });

    expect(screen.getByTestId('externalSourceWebhookUrl')).toHaveValue(
      `${PUBLIC_BASE_URL}/api/actions/events/.datadog/connector-1`
    );
    expect(screen.queryByTestId('externalSourceIngestToken')).not.toBeInTheDocument();
    expect(screen.queryByTestId('externalSourceTokenCopyNow')).not.toBeInTheDocument();
    expect(screen.queryByTestId('externalSourceTokenLoading')).not.toBeInTheDocument();
    expect(screen.queryByTestId('externalSourceTokenMissing')).not.toBeInTheDocument();
  });
});
