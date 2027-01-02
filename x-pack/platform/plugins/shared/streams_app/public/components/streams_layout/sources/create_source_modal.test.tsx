/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@kbn/i18n-react';
import { createDefaultUnit, type Unit } from '../../../services/unit_repository';
import { CreateSourceModal } from './create_source_modal';
import { selectableSignalsForSourceType } from './source_models';
import type { SourceType, SourceViewModel } from './types';

const mockTelemetryClient = {
  trackSourceCreateStarted: jest.fn(),
  trackSourceCreateCancelled: jest.fn(),
  trackSourceCredentialsCopied: jest.fn(),
};

jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: () => ({ services: { telemetryClient: mockTelemetryClient } }),
}));

const NAME_REQUIRED = 'Enter a source name.';
const NAME_DUPLICATE = 'A source with this name already exists.';
const NAME_REMOVED_UNSAVED = 'A removed source still uses this name. Save the map to free it.';
const SIGNALS_REQUIRED = 'Select at least one signal.';
const DEFAULT_UNIT_SOURCE_NAME = 'Nop';

const renderModal = (
  availableSourceTypes: SourceType[] = ['otlp'],
  {
    unitDefinition = createDefaultUnit(),
    reservedUnitDefinition = unitDefinition,
    addsToMap,
    sourceOverrides = {},
  }: {
    unitDefinition?: Unit;
    reservedUnitDefinition?: Unit;
    addsToMap?: boolean;
    sourceOverrides?: Partial<React.ComponentProps<typeof CreateSourceModal>['sources']>;
  } = {}
) => {
  const createSource = jest.fn();
  render(
    <I18nProvider>
      <CreateSourceModal
        sources={{
          createSource,
          unitDefinition,
          reservedUnitDefinition,
          availableSourceTypes,
          isUnitSaving: false,
          isGeneratingApiKey: false,
          isCreatingSource: false,
          isSavingSource: false,
          isCreateFailed: false,
          isCreatePersistFailed: false,
          ...sourceOverrides,
        }}
        onClose={jest.fn()}
        addsToMap={addsToMap}
      />
    </I18nProvider>
  );
  return { createSource };
};

const createdOtlpSource: SourceViewModel = {
  id: 'edge',
  name: 'Edge',
  type: 'otlp',
  to: null,
  endpoint: 'https://secret-cluster.example.com/otlp',
  endpoints: [],
  destinations: [],
  apiKeys: [],
  supportedTelemetry: ['logs'],
};

describe('CreateSourceModal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('shows the name error once the name was left', async () => {
    renderModal();

    expect(screen.queryByText(NAME_REQUIRED)).not.toBeInTheDocument();

    await userEvent.click(screen.getByTestId('streamsSourceNameInput'));
    await userEvent.tab();

    expect(screen.getByText(NAME_REQUIRED)).toBeInTheDocument();
  });

  it('shows the signals error once every signal is cleared', async () => {
    renderModal();

    for (const signal of selectableSignalsForSourceType('otlp')) {
      await userEvent.click(screen.getByTestId(`streamsSourceSignal-${signal}`));
    }

    expect(screen.getByText(SIGNALS_REQUIRED)).toBeInTheDocument();
    expect(screen.queryByText(NAME_REQUIRED)).not.toBeInTheDocument();
  });

  it('submits the form values', async () => {
    const { createSource } = renderModal();

    await userEvent.type(screen.getByTestId('streamsSourceNameInput'), 'Edge');
    await userEvent.click(screen.getByTestId('streamsCreateSourceContinueButton'));

    await waitFor(() =>
      expect(createSource).toHaveBeenCalledWith(
        {
          sourceType: 'otlp',
          sourceName: 'Edge',
          signals: selectableSignalsForSourceType('otlp'),
        },
        expect.anything()
      )
    );
  });

  it('creates a Managed _bulk source without a signal choice', async () => {
    const { createSource } = renderModal(['async_bulk']);

    expect(screen.queryByTestId('streamsSourceSignal-logs')).not.toBeInTheDocument();

    await userEvent.type(screen.getByTestId('streamsSourceNameInput'), 'Orders');
    await userEvent.click(screen.getByTestId('streamsCreateSourceContinueButton'));

    await waitFor(() =>
      expect(createSource).toHaveBeenCalledWith(
        { sourceType: 'async_bulk', sourceName: 'Orders', signals: [] },
        expect.anything()
      )
    );
  });

  it('shows a duplicate name error while the name is still being typed', () => {
    renderModal();
    const setSourceName = (value: string) =>
      fireEvent.change(screen.getByTestId('streamsSourceNameInput'), { target: { value } });

    setSourceName(DEFAULT_UNIT_SOURCE_NAME);

    expect(screen.getByText(NAME_DUPLICATE)).toBeInTheDocument();
    expect(screen.getByTestId('streamsCreateSourceContinueButton')).toBeDisabled();

    setSourceName('Edge');

    expect(screen.queryByText(NAME_DUPLICATE)).not.toBeInTheDocument();
    expect(screen.getByTestId('streamsCreateSourceContinueButton')).toBeEnabled();
  });

  it('names a source removed on the Map but not saved as the one holding the name', () => {
    const savedUnit = createDefaultUnit();
    renderModal(['otlp'], {
      reservedUnitDefinition: savedUnit,
      unitDefinition: { ...savedUnit, unit: { ...savedUnit.unit, sources: [] } },
    });

    fireEvent.change(screen.getByTestId('streamsSourceNameInput'), {
      target: { value: DEFAULT_UNIT_SOURCE_NAME },
    });

    expect(screen.getByText(NAME_REMOVED_UNSAVED)).toBeInTheDocument();
    expect(screen.queryByText(NAME_DUPLICATE)).not.toBeInTheDocument();
    expect(screen.getByTestId('streamsCreateSourceContinueButton')).toBeDisabled();
  });

  it('names the submit button "Add to map" when the source is added to the Map', () => {
    renderModal(['otlp'], { addsToMap: true });

    expect(screen.getByRole('button', { name: 'Add to map' })).toBeInTheDocument();
  });

  describe('telemetry', () => {
    afterEach(() => {
      Reflect.deleteProperty(document, 'execCommand');
    });

    it('reports no cancel when the source was saved but its API key failed', async () => {
      renderModal(['otlp'], {
        sourceOverrides: {
          createdSource: createdOtlpSource,
          isCreateFailed: true,
          apiKeyError: 'denied',
        },
      });

      await userEvent.click(screen.getByTestId('streamsCreateSourceErrorCloseButton'));

      expect(mockTelemetryClient.trackSourceCreateCancelled).not.toHaveBeenCalled();
    });

    it('reports a cancel when the source could not be saved', async () => {
      renderModal(['otlp'], {
        sourceOverrides: {
          createdSource: createdOtlpSource,
          isCreateFailed: true,
          isCreatePersistFailed: true,
          apiKeyError: 'boom',
        },
      });

      await userEvent.click(screen.getByTestId('streamsCreateSourceErrorCloseButton'));

      expect(mockTelemetryClient.trackSourceCreateCancelled).toHaveBeenCalledWith({
        source_type: 'otlp',
        last_step: 'error',
      });
    });

    it('reports credentials-copied with the field and never the copied text', async () => {
      Object.defineProperty(document, 'execCommand', {
        value: jest.fn(() => true),
        configurable: true,
      });
      renderModal(['otlp'], {
        sourceOverrides: {
          createdSource: createdOtlpSource,
          revealedApiKey: {
            id: 'key',
            name: 'test',
            createdAt: '2026-01-01',
            encoded: 'secret-key-value',
          },
        },
      });

      await userEvent.click(screen.getByTestId('streamsSourceEndpointCopyButton'));
      await userEvent.click(screen.getByTestId('streamsSourceApiKeyCopyButton'));
      await userEvent.click(screen.getByLabelText('Copy setup instructions to clipboard'));

      expect(mockTelemetryClient.trackSourceCredentialsCopied.mock.calls).toEqual([
        [{ source_type: 'otlp', field: 'endpoint' }],
        [{ source_type: 'otlp', field: 'key' }],
        [{ source_type: 'otlp', field: 'snippet' }],
      ]);
    });
  });
});
