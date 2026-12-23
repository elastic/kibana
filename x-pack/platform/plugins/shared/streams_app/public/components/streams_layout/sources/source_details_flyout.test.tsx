/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { SourceDetailsFlyout } from './source_details_flyout';
import type { SourceViewModel } from './types';

jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: () => ({ services: { telemetryClient: { trackSourceCredentialsCopied: jest.fn() } } }),
}));

jest.mock('./source_requests_section', () => ({
  SourceRequestsSection: () => <div data-test-subj="streamsSourceRequestsSection" />,
}));

const BULK_ENDPOINT = 'https://cluster.ingest.elastic.cloud/inputs/elasticsearch/orders/_bulk';

const source: SourceViewModel = {
  id: 'orders',
  name: 'Orders',
  type: 'async_bulk',
  to: null,
  endpoint: BULK_ENDPOINT,
  endpoints: [{ id: 'bulk', url: BULK_ENDPOINT }],
  destinations: [],
  apiKeys: [],
  supportedTelemetry: ['docs'],
};

const sources = {
  deleteSource: jest.fn(),
  generateApiKey: jest.fn(),
  deleteApiKey: jest.fn(),
  isGeneratingApiKey: false,
  isLoadingApiKeys: false,
};

const flyout = (isUnsaved: boolean) => (
  <I18nProvider>
    <SourceDetailsFlyout
      sources={sources}
      source={source}
      onClose={jest.fn()}
      isUnsaved={isUnsaved}
    />
  </I18nProvider>
);

describe('SourceDetailsFlyout', () => {
  it('shows a hint to save the map, and no setup instructions or API key, for an unsaved source', () => {
    const { rerender } = render(flyout(false));

    expect(screen.queryByTestId('streamsSourceUnsavedHint')).not.toBeInTheDocument();
    expect(screen.getByTestId('streamsSourceRequestsSection')).toBeInTheDocument();
    expect(screen.getByText('Bulk endpoint')).toBeInTheDocument();
    expect(screen.getByTestId('streamsSourceSetupNotes')).toBeInTheDocument();
    expect(screen.getByText('API key')).toBeInTheDocument();
    expect(screen.getByTestId('streamsSourceGenerateApiKeyButton')).toBeInTheDocument();

    rerender(flyout(true));

    expect(screen.getByTestId('streamsSourceUnsavedHint')).toHaveTextContent(
      "Save the map to see this source's endpoint and generate an API key."
    );
    expect(screen.queryByTestId('streamsSourceRequestsSection')).not.toBeInTheDocument();
    expect(screen.queryByTestId('streamsSourceSetupNotes')).not.toBeInTheDocument();
    expect(screen.queryByText('Bulk endpoint')).not.toBeInTheDocument();
    expect(screen.queryByText('API key')).not.toBeInTheDocument();
    expect(screen.queryByTestId('streamsSourceNoApiKeys')).not.toBeInTheDocument();
    expect(screen.queryByTestId('streamsSourceGenerateApiKeyButton')).not.toBeInTheDocument();
  });
});
