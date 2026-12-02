/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { ConnectedSeverityPicker } from './connected_severity_picker';

const mockMutate = jest.fn();
const mockAddDanger = jest.fn();

jest.mock('@kbn/kibana-react-plugin/public', () => ({
  useKibana: () => ({ services: { notifications: { toasts: { addDanger: mockAddDanger } } } }),
}));
jest.mock('../../../investigations/hooks/use_can_manage_investigations', () => ({
  useCanManageInvestigations: () => true,
}));
jest.mock('../../../investigations/hooks/use_investigation', () => ({
  useInvestigation: () => ({ data: { metadata: { severity: 'high' } } }),
}));
jest.mock('../../../investigations/hooks/use_investigations_api', () => ({
  useSetInvestigationSeverity: () => ({ mutate: mockMutate, isLoading: false }),
}));

const renderPicker = (refetchConversation?: () => Promise<void>) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ConnectedSeverityPicker
        conversationId="c-1"
        severity="high"
        refetchConversation={refetchConversation}
      />
    </QueryClientProvider>
  );

const pick = () => {
  fireEvent.click(screen.getByTestId('connectedSeverityPicker'));
  fireEvent.click(screen.getByTestId('severityPickerOption-low'));
};

describe('ConnectedSeverityPicker', () => {
  beforeEach(() => jest.clearAllMocks());

  it('shows the picked severity while the request is still running', () => {
    renderPicker();

    pick();

    expect(screen.getByTestId('connectedSeverityPicker')).toHaveTextContent('Low');
  });

  it('drops the picked value once the refetch finishes, even when the server holds another severity', async () => {
    renderPicker();
    pick();

    const [, { onSuccess }] = mockMutate.mock.calls[0];
    await act(async () => {
      await onSuccess();
    });

    expect(screen.getByTestId('connectedSeverityPicker')).toHaveTextContent('High');
  });

  it('shows the spinner and blocks another pick until the refetch finishes', async () => {
    let finishRefetch: () => void = () => {};
    const refetchConversation = jest.fn(
      () => new Promise<void>((resolve) => (finishRefetch = resolve))
    );
    renderPicker(refetchConversation);
    expect(screen.queryByTestId('connectedSeverityPickerLoading')).not.toBeInTheDocument();
    pick();

    // The request itself is done, the refetch is not.
    const [, { onSuccess }] = mockMutate.mock.calls[0];
    let succeeded: Promise<void> = Promise.resolve();
    act(() => {
      succeeded = onSuccess();
    });

    expect(screen.getByTestId('connectedSeverityPickerLoading')).toBeInTheDocument();
    // The popover of the pick closes with an animation.
    await waitFor(() =>
      expect(screen.queryByTestId('severityPickerOption-low')).not.toBeInTheDocument()
    );
    fireEvent.click(screen.getByTestId('connectedSeverityPicker'));
    expect(screen.queryByTestId('severityPickerOption-medium')).not.toBeInTheDocument();

    await act(async () => {
      finishRefetch();
      await succeeded;
    });

    expect(screen.queryByTestId('connectedSeverityPickerLoading')).not.toBeInTheDocument();
  });

  it('reverts to the stored severity and reports it when the request fails', () => {
    renderPicker();
    pick();

    const [, { onError }] = mockMutate.mock.calls[0];
    act(() => onError());

    expect(screen.getByTestId('connectedSeverityPicker')).toHaveTextContent('High');
    expect(screen.queryByTestId('connectedSeverityPickerLoading')).not.toBeInTheDocument();
    expect(mockAddDanger).toHaveBeenCalledTimes(1);
  });
});
