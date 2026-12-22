/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import type { Investigation } from '@kbn/agentic-investigations-common';
import { ConnectedDeleteInvestigationModal } from './connected_delete_investigation_modal';

const mockAddSuccess = jest.fn();
const mockAddError = jest.fn();

jest.mock('@kbn/kibana-react-plugin/public', () => ({
  useKibana: () => ({
    services: {
      notifications: { toasts: { addSuccess: mockAddSuccess, addError: mockAddError } },
    },
  }),
}));

const investigation = {
  id: 'conv-1',
  conversationId: 'conv-1',
  title: 'Checkout errors',
} as Investigation;

const renderModal = (onDelete: () => Promise<void>) => {
  const onClose = jest.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ConnectedDeleteInvestigationModal
        investigation={investigation}
        onClose={onClose}
        onDelete={onDelete}
      />
    </QueryClientProvider>
  );
  fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
  return { onClose };
};

describe('ConnectedDeleteInvestigationModal', () => {
  beforeEach(() => jest.clearAllMocks());

  it('deletes through the host and reports it once the investigation is gone', async () => {
    const onDelete = jest.fn(async () => {});
    renderModal(onDelete);

    await waitFor(() => expect(mockAddSuccess).toHaveBeenCalled());
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it('reports a failed delete and closes, leaving the flyout to the host', async () => {
    const { onClose } = renderModal(jest.fn(async () => Promise.reject(new Error('Forbidden'))));

    await waitFor(() => expect(mockAddError).toHaveBeenCalled());
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockAddSuccess).not.toHaveBeenCalled();
  });
});
