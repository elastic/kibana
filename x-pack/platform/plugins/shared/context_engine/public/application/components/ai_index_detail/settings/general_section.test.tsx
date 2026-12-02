/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { coreMock } from '@kbn/core/public/mocks';
import { I18nProvider } from '@kbn/i18n-react';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { QueryClient, QueryClientProvider, useQuery } from '@kbn/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { MAX_AI_INDEX_DESCRIPTION_LENGTH } from '../../../../../common/constants';
import type { GetAiIndexResponse } from '../../../../../common/http_api/ai_indices';
import { contextEngineQueryKeys } from '../../../hooks/query_keys';
import { GeneralSection } from './general_section';

let services: ReturnType<typeof coreMock.createStart>;

const aiIndex: GetAiIndexResponse = {
  id: 'my-ai-index',
  managed: false,
  dest: { type: 'data_stream', value: 'ai-index-ds-my-ai-index' },
  automations: [],
  sources: [],
  traces: [],
  date_created: '2026-01-01T00:00:00.000Z',
  date_modified: '2026-01-01T00:00:00.000Z',
};

const renderWithProviders = (
  ui: React.ReactElement,
  coreServices: ReturnType<typeof coreMock.createStart> = coreMock.createStart(),
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
) => {
  services = coreServices;
  return render(
    <I18nProvider>
      <EuiProvider>
        <KibanaContextProvider services={services}>
          <QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>
        </KibanaContextProvider>
      </EuiProvider>
    </I18nProvider>
  );
};

describe('GeneralSection', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders the General panel and existing description in the textarea', () => {
    renderWithProviders(
      <GeneralSection
        isLoading={false}
        aiIndex={{ ...aiIndex, description: 'My custom description' }}
      />
    );

    expect(screen.getByTestId('contextAiIndexSettingsGeneral')).toBeInTheDocument();
    expect(screen.getByText('General')).toBeInTheDocument();
    expect(screen.getByTestId('contextDescriptionTextArea')).toHaveValue('My custom description');
  });

  it('uses the shared description field, without its help text (the row already explains it)', () => {
    renderWithProviders(<GeneralSection isLoading={false} aiIndex={aiIndex} />);

    expect(screen.getByTestId('contextDescriptionTextArea')).toHaveAttribute(
      'placeholder',
      expect.stringContaining('knowledge documents')
    );
    expect(screen.queryByText(/Important: This description shapes/)).not.toBeInTheDocument();
  });

  it('does not show save or discard for trailing whitespace only', () => {
    renderWithProviders(
      <GeneralSection
        isLoading={false}
        aiIndex={{ ...aiIndex, description: 'My custom description' }}
      />
    );

    fireEvent.change(screen.getByTestId('contextDescriptionTextArea'), {
      target: { value: 'My custom description  ' },
    });

    expect(screen.queryByTestId('contextDescriptionSaveButton')).not.toBeInTheDocument();
    expect(screen.queryByTestId('contextDescriptionCancelButton')).not.toBeInTheDocument();
  });

  it('does not show save or discard until the description changes', () => {
    renderWithProviders(
      <GeneralSection
        isLoading={false}
        aiIndex={{ ...aiIndex, description: 'My custom description' }}
      />
    );

    expect(screen.queryByTestId('contextDescriptionSaveButton')).not.toBeInTheDocument();
    expect(screen.queryByTestId('contextDescriptionCancelButton')).not.toBeInTheDocument();
  });

  it('shows Save changes and Discard after typing', () => {
    renderWithProviders(
      <GeneralSection
        isLoading={false}
        aiIndex={{ ...aiIndex, description: 'My custom description' }}
      />
    );

    fireEvent.change(screen.getByTestId('contextDescriptionTextArea'), {
      target: { value: 'Updated description' },
    });

    expect(screen.getByTestId('contextDescriptionSaveButton')).toHaveTextContent('Save changes');
    expect(screen.getByTestId('contextDescriptionCancelButton')).toHaveTextContent('Discard');
  });

  it('does not render a divider between the description field and dirty actions', () => {
    renderWithProviders(
      <GeneralSection
        isLoading={false}
        aiIndex={{ ...aiIndex, description: 'My custom description' }}
      />
    );

    fireEvent.change(screen.getByTestId('contextDescriptionTextArea'), {
      target: { value: 'Updated description' },
    });

    expect(screen.getByTestId('contextDescriptionSaveButton')).toBeInTheDocument();
    expect(screen.getByTestId('contextAiIndexSettingsGeneral').querySelector('hr')).toBeNull();
  });

  it('restores the saved description when Discard is clicked', () => {
    renderWithProviders(
      <GeneralSection
        isLoading={false}
        aiIndex={{ ...aiIndex, description: 'My custom description' }}
      />
    );

    fireEvent.change(screen.getByTestId('contextDescriptionTextArea'), {
      target: { value: 'Draft that should be discarded' },
    });
    fireEvent.click(screen.getByTestId('contextDescriptionCancelButton'));

    expect(screen.getByTestId('contextDescriptionTextArea')).toHaveValue('My custom description');
    expect(screen.queryByTestId('contextDescriptionSaveButton')).not.toBeInTheDocument();
  });

  it('saves via PUT', async () => {
    const testServices = coreMock.createStart();
    testServices.http.put.mockResolvedValue({ status: 'updated' });

    renderWithProviders(
      <GeneralSection
        isLoading={false}
        aiIndex={{ ...aiIndex, description: 'My custom description' }}
      />,
      testServices
    );

    fireEvent.change(screen.getByTestId('contextDescriptionTextArea'), {
      target: { value: 'Updated description' },
    });
    fireEvent.click(screen.getByTestId('contextDescriptionSaveButton'));

    await waitFor(() => {
      expect(testServices.http.put).toHaveBeenCalledWith(
        '/api/context_engine/ai_index/my-ai-index',
        expect.objectContaining({
          body: JSON.stringify({
            dest: { type: 'data_stream', value: 'ai-index-ds-my-ai-index' },
            automations: [],
            sources: [],
            description: 'Updated description',
            traces: [],
          }),
        })
      );
    });

    await waitFor(() => {
      expect(screen.queryByTestId('contextDescriptionSaveButton')).not.toBeInTheDocument();
    });
  });

  it('holds the field until the AI index has reloaded, then shows the reloaded description', async () => {
    const testServices = coreMock.createStart();
    testServices.http.put.mockResolvedValue({ status: 'updated' });
    let finishReload: () => void = () => {};
    const getAiIndex = jest
      .fn()
      .mockResolvedValueOnce({ ...aiIndex, description: 'My custom description' })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishReload = () => resolve({ ...aiIndex, description: 'Reloaded description' });
          })
      );

    // The page reads the AI index from the same query the save reloads.
    const PageHarness = () => {
      const { data } = useQuery({
        queryKey: contextEngineQueryKeys.aiIndex.detail(aiIndex.id),
        queryFn: getAiIndex,
      });
      return <GeneralSection isLoading={data === undefined} aiIndex={data} />;
    };

    renderWithProviders(<PageHarness />, testServices);
    await waitFor(() =>
      expect(screen.getByTestId('contextDescriptionTextArea')).toHaveValue('My custom description')
    );

    fireEvent.change(screen.getByTestId('contextDescriptionTextArea'), {
      target: { value: 'Updated description' },
    });
    fireEvent.click(screen.getByTestId('contextDescriptionSaveButton'));
    await waitFor(() => expect(getAiIndex).toHaveBeenCalledTimes(2));

    expect(screen.getByTestId('contextDescriptionTextArea')).toBeDisabled();

    await act(async () => {
      finishReload();
    });

    await waitFor(() =>
      expect(screen.getByTestId('contextDescriptionTextArea')).toHaveValue('Reloaded description')
    );
    expect(screen.getByTestId('contextDescriptionTextArea')).toBeEnabled();
    expect(screen.queryByTestId('contextDescriptionSaveButton')).not.toBeInTheDocument();
  });

  it('shows a save that is still running after the section opened again', async () => {
    const testServices = coreMock.createStart();
    testServices.http.put.mockImplementation(() => new Promise(() => {}));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const section = <GeneralSection isLoading={false} aiIndex={aiIndex} />;

    const { unmount } = renderWithProviders(section, testServices, queryClient);
    fireEvent.change(screen.getByTestId('contextDescriptionTextArea'), {
      target: { value: 'Updated description' },
    });
    fireEvent.click(screen.getByTestId('contextDescriptionSaveButton'));
    await waitFor(() => expect(testServices.http.put).toHaveBeenCalled());

    // The user opens another tab and comes back while the save runs.
    unmount();
    renderWithProviders(section, testServices, queryClient);

    expect(screen.getByTestId('contextDescriptionTextArea')).toBeDisabled();
    expect(screen.getByTestId('contextDescriptionSaveButton')).toBeDisabled();
    expect(screen.getByTestId('contextDescriptionCancelButton')).toBeDisabled();
  });

  it('disables Save and shows an error when over MAX_AI_INDEX_DESCRIPTION_LENGTH', () => {
    renderWithProviders(<GeneralSection isLoading={false} aiIndex={aiIndex} />);

    fireEvent.change(screen.getByTestId('contextDescriptionTextArea'), {
      target: { value: 'a'.repeat(MAX_AI_INDEX_DESCRIPTION_LENGTH + 1) },
    });

    const generalPanel = screen.getByTestId('contextAiIndexSettingsGeneral');
    expect(
      within(generalPanel).getByText(/1 character over the 2,048 character limit/)
    ).toBeInTheDocument();
    expect(screen.getByTestId('contextDescriptionSaveButton')).toBeDisabled();
  });

  it('disables the textarea for a managed AI index', () => {
    renderWithProviders(
      <GeneralSection
        isLoading={false}
        aiIndex={{ ...aiIndex, managed: true, description: 'Managed description' }}
      />
    );

    expect(screen.getByTestId('contextDescriptionTextArea')).toBeDisabled();
  });

  it('shows a skeleton instead of the textarea while loading', () => {
    renderWithProviders(
      <GeneralSection isLoading aiIndex={{ ...aiIndex, description: 'My custom description' }} />
    );

    expect(screen.getByTestId('contextAiIndexSettingsGeneral')).toBeInTheDocument();
    expect(screen.queryByTestId('contextDescriptionTextArea')).not.toBeInTheDocument();
    expect(screen.getByTestId('contextAiIndexSettingsGeneralLoading')).toBeInTheDocument();
  });
});
