/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import '@testing-library/jest-dom';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { ConnectEndpointPanel } from './connect_endpoint_panel';
import { renderWithServices } from './add_data.mock';

const ES_URL = 'https://abc.es.example.com:443';
const OTLP_URL = 'https://otlp.example.com:443';

describe('ConnectEndpointPanel', () => {
  it("shows the deployment's Elasticsearch endpoint", async () => {
    renderWithServices(<ConnectEndpointPanel />, { elasticsearchUrl: ES_URL });

    await waitFor(() => expect(screen.getByTestId('alertZeroAddDataEndpoint')).toHaveValue(ES_URL));
    expect(screen.getByTestId('alertZeroAddDataEndpointTab-elasticsearch')).toBeInTheDocument();
    expect(screen.queryByTestId('alertZeroAddDataEndpointTab-openTelemetry')).toBeNull();
  });

  it('says the endpoint is not available when the deployment has no public URL', async () => {
    renderWithServices(<ConnectEndpointPanel />);

    const field = await screen.findByTestId('alertZeroAddDataEndpoint');
    expect(field).toHaveValue('');
    expect(field).toHaveAttribute('placeholder', 'Not available for this deployment');
    expect(screen.queryByTestId('alertZeroAddDataEndpointCopy')).toBeNull();
  });

  it('adds an OpenTelemetry tab for a managed OTLP endpoint and switches to it', async () => {
    renderWithServices(<ConnectEndpointPanel />, { elasticsearchUrl: ES_URL, otlpUrl: OTLP_URL });

    fireEvent.click(await screen.findByTestId('alertZeroAddDataEndpointTab-openTelemetry'));

    expect(screen.getByTestId('alertZeroAddDataEndpoint')).toHaveValue(OTLP_URL);
  });

  it('creates an API key and shows it once, for a user who can manage keys', async () => {
    const post = jest.fn().mockResolvedValue({ encoded: 'ZW5jb2RlZA==' });
    renderWithServices(<ConnectEndpointPanel />, { canManageApiKeys: true, post });

    expect(screen.getByTestId('alertZeroAddDataApiKey')).toHaveAttribute(
      'placeholder',
      'No API key yet'
    );
    fireEvent.click(screen.getByTestId('alertZeroAddDataCreateKey'));

    await waitFor(() =>
      expect(screen.getByTestId('alertZeroAddDataApiKey')).toHaveValue('ZW5jb2RlZA==')
    );
    expect(post).toHaveBeenCalledWith(
      '/internal/security/api_key',
      expect.objectContaining({ body: expect.stringContaining('"expiration":"90d"') })
    );
    expect(screen.queryByTestId('alertZeroAddDataCreateKey')).toBeNull();
    expect(
      screen.getByText('Copy this key now. You will not be able to see it again.')
    ).toBeVisible();
  });

  it('offers Open in API keys and an enabled Create key only to a user who can manage keys', () => {
    renderWithServices(<ConnectEndpointPanel />);

    expect(screen.getByTestId('alertZeroAddDataCreateKey')).toBeDisabled();
    expect(screen.queryByTestId('alertZeroAddDataOpenApiKeys')).toBeNull();
  });

  it('opens API keys management, letting the host close first', () => {
    const onNavigate = jest.fn();
    renderWithServices(<ConnectEndpointPanel onNavigate={onNavigate} />, {
      canManageApiKeys: true,
    });

    const link = screen.getByTestId('alertZeroAddDataOpenApiKeys');
    expect(link).toHaveAttribute('href', '/app/management/security/api_keys');
    fireEvent.click(link);

    expect(onNavigate).toHaveBeenCalled();
  });
});
