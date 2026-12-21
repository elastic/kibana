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

const mockDelete = jest.fn();
const mockAddSuccess = jest.fn();
const mockAddError = jest.fn();

jest.mock('@kbn/kibana-react-plugin/public', () => ({
  useKibana: () => ({
    services: {
      http: { delete: mockDelete },
      notifications: { toasts: { addSuccess: mockAddSuccess, addError: mockAddError } },
    },
  }),
}));

const investigation = {
  id: 'conv-1',
  conversationId: 'conv-1',
  title: 'Checkout errors',
} as Investigation;

const renderModal = () => {
  const onClose = jest.fn();
  const onDeleting = jest.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ConnectedDeleteInvestigationModal
        investigation={investigation}
        onClose={onClose}
        onDeleting={onDeleting}
      />
    </QueryClientProvider>
  );
  fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
  return { onClose, onDeleting };
};

describe('ConnectedDeleteInvestigationModal', () => {
  beforeEach(() => jest.clearAllMocks());

  it("lets the host close the flyout as soon as the conversation's delete starts, then reports it", async () => {
    let finishDelete: () => void = () => {};
    mockDelete.mockReturnValue(new Promise<void>((resolve) => (finishDelete = resolve)));
    const { onDeleting } = renderModal();

    expect(mockDelete).toHaveBeenCalledWith('/api/agent_builder/conversations/conv-1', {
      version: '2023-10-31',
    });
    expect(onDeleting).toHaveBeenCalledTimes(1);
    expect(mockAddSuccess).not.toHaveBeenCalled();

    finishDelete();
    await waitFor(() => expect(mockAddSuccess).toHaveBeenCalled());
  });

  it('reports a failed delete', async () => {
    mockDelete.mockRejectedValue(new Error('Forbidden'));
    renderModal();

    await waitFor(() => expect(mockAddError).toHaveBeenCalled());
    expect(mockAddSuccess).not.toHaveBeenCalled();
  });
});
