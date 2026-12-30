/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { withDiscardDestination } from '@kbn/streams-schema';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createActor, createMachine } from 'xstate';
import { isolateSourceLine } from '../../services/unit_connections';
import type { ProcessingNodeRef } from '../../services/unit_graph';
import type { Unit } from '../../services/unit_repository';
import {
  definitionOf,
  singleProcessorCatalogue,
  withDefinition,
} from '../component_definition_form/test_helpers';
import { createFixtureUnitPreviewClient } from '../../services/unit_preview_client/fixture_unit_preview_client';
import { ProcessingFlyout } from '.';
import { UnitPreviewClientProvider } from './preview/unit_preview_client_provider';
import { processingFlyoutMachine } from './state_management/processing_flyout_machine';

const mockCloseProcessingFlyout = jest.fn();
const mockOpenConfirm = jest.fn();
const mockFetch = jest.fn();
const emptyUnit: Unit = {
  unit: { sources: [], destinations: [], pipelines: [] },
  ui_metadata: {},
};
const mockStagedUnit = { current: emptyUnit };
const mockSavedUnit = { current: emptyUnit };
const setCatalogue = singleProcessorCatalogue('set');
const mockCatalogue = { current: setCatalogue };
// The preview pane samples through this client, so `mockFetch` only sees the calls of the editor.
const previewClient = createFixtureUnitPreviewClient({ scenario: 'noData' });
const mockSample = jest.spyOn(previewClient, 'sample');

jest.mock('../../hooks/use_kibana', () => ({
  useKibana: () => ({
    core: { overlays: { openConfirm: mockOpenConfirm } },
    dependencies: {
      start: {
        streams: { streamsRepositoryClient: { fetch: mockFetch } },
      },
    },
  }),
}));

// The table of the preview is tested with the pane. Inside the flyout, jsdom takes minutes to
// work out which of its cells can take the focus, so here it is a list of its columns.
jest.mock('../stream_management/data_management/shared', () => ({
  MemoPreviewTable: ({
    documents,
    columnOrderHint = [],
  }: {
    documents: Array<Record<string, unknown>>;
    columnOrderHint?: string[];
  }) => (
    <div data-test-subj="previewTableStub">
      {[...new Set([...columnOrderHint, ...documents.flatMap((row) => Object.keys(row))])].map(
        (column) => (
          <span key={column} role="columnheader">
            {column}
          </span>
        )
      )}
    </div>
  ),
}));

jest.mock('../../services/component_catalogue', () => ({
  ...jest.requireActual('../../services/component_catalogue'),
  useComponentCatalogue: () => ({
    catalogue: mockCatalogue.current,
    editableCatalogue: mockCatalogue.current,
  }),
}));

jest.mock('../stream_management/data_management/stream_detail_canvas/state_management', () => ({
  useCanvasEvents: () => ({ closeProcessingFlyout: mockCloseProcessingFlyout }),
  useCanvasUnitDefinition: () => mockStagedUnit.current,
  useCanvasPersistedUnit: () => mockSavedUnit.current,
}));

const slot: ProcessingNodeRef = { kind: 'pipeline', pipelineId: 'p-source' };

const renderFlyout = ({ initialCreate = true, readOnly = false, client = previewClient } = {}) => {
  const parentRef = createActor(createMachine({})).start();
  const ref = createActor(processingFlyoutMachine, {
    input: {
      slot,
      telemetry: ['logs'],
      processors: mockStagedUnit.current.unit.processors ?? [],
      editable: true,
      initialCreate: initialCreate ? { position: 'start' } : undefined,
      parentRef,
    },
  }).start();
  const flyout = { slot, ref };
  render(
    <EuiProvider>
      <UnitPreviewClientProvider client={client}>
        <ProcessingFlyout flyout={flyout} readOnly={readOnly} />
      </UnitPreviewClientProvider>
    </EuiProvider>
  );
};

beforeEach(() => {
  mockCloseProcessingFlyout.mockReset();
  mockSample.mockClear();
  mockOpenConfirm.mockReset().mockResolvedValue(false);
  mockFetch.mockReset().mockResolvedValue({ valid: true, diagnostics: [] });
  mockCatalogue.current = setCatalogue;
  mockSavedUnit.current = emptyUnit;
  mockStagedUnit.current = emptyUnit;
});

it('offers no nop destination, neither Discard nor another one, to a processor that refers to one', () => {
  const definition = definitionOf('set');
  mockCatalogue.current = withDefinition(setCatalogue, {
    ...definition,
    fields: [
      ...definition.fields,
      { name: 'target', type: 'component_reference', component_kinds: ['destination'] },
    ],
  });
  mockStagedUnit.current = {
    ...emptyUnit,
    unit: withDiscardDestination({
      ...emptyUnit.unit,
      destinations: [
        { id: 'es', type: 'elasticsearch', supported_telemetry: ['logs'] },
        { id: 'user-nop', type: 'nop', supported_telemetry: ['logs'] },
      ],
    }),
  };
  renderFlyout();

  const target = screen.getByTestId('componentDefinitionFormReference-target');
  fireEvent.click(within(target).getByTestId('comboBoxToggleListButton'));

  const options = within(screen.getByTestId(/comboBoxOptionsList/)).getAllByRole('option');
  expect(options.map(({ textContent }) => textContent)).toEqual(['es']);
});

it('opens the processor editor when adding processing on an unsaved connection', () => {
  mockStagedUnit.current = {
    ...emptyUnit,
    unit: {
      ...emptyUnit.unit,
      pipelines: [
        {
          id: slot.pipelineId,
          supported_telemetry: ['logs'],
          config: [
            { name: 'sources', value: ['source'] },
            { name: 'destinations', value: ['es'] },
          ],
        },
      ],
    },
  };
  renderFlyout();

  expect(screen.getByTestId('streamsProcessingFlyoutNewStep')).toBeInTheDocument();
});

it('opens a shared processor for editing when its other connection has unsaved changes', () => {
  const savedPipeline: Unit['unit']['pipelines'][number] = {
    id: slot.pipelineId,
    supported_telemetry: ['logs'],
    config: [
      { name: 'processors', value: ['shared'] },
      { name: 'destinations', value: ['es'] },
    ],
  };
  const otherPipeline = { ...savedPipeline, id: 'other' };
  const stagedOtherPipeline: Unit['unit']['pipelines'][number] = {
    ...otherPipeline,
    config: [{ name: 'processors', value: ['shared'] }],
  };
  mockSavedUnit.current = {
    ...emptyUnit,
    unit: {
      ...emptyUnit.unit,
      processors: [{ id: 'shared', type: 'set', supported_telemetry: ['logs'] }],
      pipelines: [savedPipeline, otherPipeline],
    },
  };
  mockStagedUnit.current = {
    ...mockSavedUnit.current,
    unit: { ...mockSavedUnit.current.unit, pipelines: [savedPipeline, stagedOtherPipeline] },
  };
  renderFlyout({ initialCreate: false });

  fireEvent.click(screen.getByTestId('streamsProcessingFlyoutStepTitle'));
  expect(screen.getByTestId('streamsProcessingFlyoutSharedProcessor')).toBeInTheDocument();
});

it('checks a new processor under an ID that is free in both the saved and staged units', async () => {
  mockSavedUnit.current = {
    ...emptyUnit,
    unit: {
      ...emptyUnit.unit,
      processors: [{ id: 'set-1', type: 'set', supported_telemetry: ['logs'] }],
    },
  };
  renderFlyout();

  const pathInput = within(screen.getByTestId('componentDefinitionFormPath-path')).getByTestId(
    'comboBoxSearchInput'
  );
  fireEvent.change(pathInput, { target: { value: 'team' } });
  fireEvent.keyDown(pathInput, { key: 'Enter' });
  fireEvent.change(screen.getByTestId('componentDefinitionFormLiteral-value'), {
    target: { value: 'core' },
  });
  fireEvent.click(screen.getByTestId('streamsProcessingFlyoutEditorSubmit'));

  await waitFor(() =>
    expect(mockFetch).toHaveBeenCalledWith('POST /internal/streams/components/_validate', {
      params: {
        body: {
          kind: 'processor',
          component: expect.objectContaining({ id: 'set-2', type: 'set' }),
        },
      },
      signal: expect.any(AbortSignal),
    })
  );
});

describe('preview pane', () => {
  const connectedUnit: Unit = {
    ...emptyUnit,
    unit: {
      sources: [{ id: 'source', type: 'otlp', supported_telemetry: ['logs'] }],
      destinations: [{ id: 'es', type: 'elasticsearch', supported_telemetry: ['logs'] }],
      processors: [{ id: 'set-1', type: 'set', supported_telemetry: ['logs'] }],
      pipelines: [
        {
          id: slot.pipelineId,
          supported_telemetry: ['logs'],
          config: [
            { name: 'sources', value: ['source'] },
            { name: 'processors', value: ['set-1'] },
            { name: 'destinations', value: ['es'] },
          ],
        },
      ],
    },
  };

  it('samples the node of the flyout next to its processors', async () => {
    mockSavedUnit.current = connectedUnit;
    mockStagedUnit.current = connectedUnit;
    renderFlyout({ initialCreate: false });

    expect(
      within(screen.getByTestId('streamsProcessingFlyoutProcessors')).getByTestId(
        'streamsProcessingFlyoutStepTitle'
      )
    ).toBeInTheDocument();
    expect(await screen.findByTestId('streamsSamplePreviewEmpty-noData')).toBeInTheDocument();
    expect(mockSample).toHaveBeenCalledTimes(1);
    expect(mockSample).toHaveBeenCalledWith(
      expect.objectContaining({ node: { pipeline: slot.pipelineId }, signal: 'logs' }),
      { signal: expect.any(AbortSignal) }
    );
  });

  it('puts a separator that can be dragged between the processors and the preview', () => {
    renderFlyout();

    expect(screen.getByTestId('streamsProcessingFlyoutResize')).toBeInTheDocument();
    expect(screen.getByTestId('streamsProcessingFlyoutProcessors')).toBeInTheDocument();
    expect(
      within(screen.getByTestId('streamsProcessingFlyoutPreview')).getByTestId(
        'streamsSamplePreviewPane'
      )
    ).toBeInTheDocument();
  });

  it('hides the preview once a sample says it is not configured, and does not ask again', async () => {
    const client = createFixtureUnitPreviewClient({ scenario: 'notConfigured' });
    const sample = jest.spyOn(client, 'sample');
    mockSavedUnit.current = connectedUnit;
    mockStagedUnit.current = connectedUnit;
    const createFlyout = () => ({
      slot,
      ref: createActor(processingFlyoutMachine, {
        input: {
          slot,
          telemetry: ['logs'],
          processors: connectedUnit.unit.processors ?? [],
          editable: true,
          parentRef: createActor(createMachine({})).start(),
        },
      }).start(),
    });
    // The provider is the page: it outlives the flyout, and so does what it learnt.
    const page = (key: string) => (
      <I18nProvider>
        <EuiProvider>
          <UnitPreviewClientProvider client={client}>
            <ProcessingFlyout key={key} flyout={createFlyout()} />
          </UnitPreviewClientProvider>
        </EuiProvider>
      </I18nProvider>
    );
    const { rerender } = render(page('first'));

    await waitFor(() =>
      expect(screen.queryByTestId('streamsSamplePreviewPane')).not.toBeInTheDocument()
    );
    expect(screen.queryByTestId('streamsProcessingFlyoutResize')).not.toBeInTheDocument();
    expect(
      within(screen.getByTestId('streamsProcessingFlyoutProcessors')).getByTestId(
        'streamsProcessingFlyoutStepTitle'
      )
    ).toBeInTheDocument();
    expect(sample).toHaveBeenCalledTimes(1);

    rerender(page('second'));

    expect(screen.queryByTestId('streamsSamplePreviewPane')).not.toBeInTheDocument();
    expect(screen.getByTestId('streamsProcessingFlyoutStepTitle')).toBeInTheDocument();
    expect(sample).toHaveBeenCalledTimes(1);
  });

  it('samples a line that shares its pipeline as the pipeline of its own it would get', async () => {
    // One source feeds two destinations from one pipeline.
    const sharedUnit: Unit = {
      ...emptyUnit,
      unit: {
        sources: [{ id: 'source', type: 'otlp', supported_telemetry: ['logs'] }],
        destinations: [
          { id: 'es', type: 'elasticsearch', supported_telemetry: ['logs'] },
          { id: 'es-2', type: 'elasticsearch', supported_telemetry: ['logs'] },
        ],
        pipelines: [
          {
            id: 'main',
            supported_telemetry: ['logs'],
            config: [
              { name: 'sources', value: ['source'] },
              { name: 'destinations', value: ['es', 'es-2'] },
            ],
          },
        ],
      },
    };
    mockSavedUnit.current = sharedUnit;
    mockStagedUnit.current = sharedUnit;
    const line = { sourceId: 'source', destinationId: 'es-2' };
    const isolated = isolateSourceLine(sharedUnit, line.sourceId, line.destinationId);
    if (!isolated) {
      throw new Error('The line cannot be isolated');
    }
    const lineSlot: ProcessingNodeRef = { kind: 'pipeline', pipelineId: isolated.pipelineId };
    const ref = createActor(processingFlyoutMachine, {
      input: {
        slot: lineSlot,
        telemetry: ['logs'],
        processors: [],
        editable: true,
        parentRef: createActor(createMachine({})).start(),
      },
    }).start();
    render(
      <EuiProvider>
        <UnitPreviewClientProvider client={previewClient}>
          <ProcessingFlyout flyout={{ slot: lineSlot, ref, line }} />
        </UnitPreviewClientProvider>
      </EuiProvider>
    );

    expect(await screen.findByTestId('streamsSamplePreviewEmpty-noData')).toBeInTheDocument();
    expect(mockSample).toHaveBeenCalledTimes(1);
    const [request] = mockSample.mock.calls[0];
    expect(request.node).toEqual({ pipeline: isolated.pipelineId });
    expect(request.unit.pipelines.map(({ id }) => id)).toContain(isolated.pipelineId);
  });

  it('does not sample for a node that is not in the unit yet', () => {
    renderFlyout();

    expect(screen.getByTestId('streamsSamplePreviewEmpty-notConnected')).toBeInTheDocument();
    expect(mockSample).not.toHaveBeenCalled();
  });

  it('does not sample for a read-only user', () => {
    mockSavedUnit.current = connectedUnit;
    mockStagedUnit.current = connectedUnit;
    renderFlyout({ initialCreate: false, readOnly: true });

    expect(screen.getByTestId('streamsSamplePreviewEmpty-cannotSample')).toBeInTheDocument();
    expect(mockSample).not.toHaveBeenCalled();
  });

  describe('simulating the processors', () => {
    const setProcessor: NonNullable<Unit['unit']['processors']>[number] = {
      id: 'set-1',
      type: 'set',
      supported_telemetry: ['logs'],
      config: [
        {
          name: 'operations',
          value: [{ action: 'update', location: 'attributes', path: 'secret', value: 'x' }],
        },
      ],
    };
    const simulatedUnit: Unit = {
      ...connectedUnit,
      unit: { ...connectedUnit.unit, processors: [setProcessor] },
    };

    const renderSimulated = () => {
      const client = createFixtureUnitPreviewClient({ scenario: 'records' });
      const simulate = jest.spyOn(client, 'simulate');
      mockSavedUnit.current = simulatedUnit;
      mockStagedUnit.current = simulatedUnit;
      renderFlyout({ initialCreate: false, client });
      return simulate;
    };

    const operationsOf = (simulate: jest.SpyInstance, call: number) =>
      simulate.mock.calls[call][0].unit.processors?.[0].config;

    const changePath = (value: string) => {
      const input = within(screen.getByTestId('componentDefinitionFormPath-path')).getByTestId(
        'comboBoxSearchInput'
      );
      fireEvent.change(input, { target: { value } });
      fireEvent.keyDown(input, { key: 'Enter' });
    };

    it('simulates the list, then what is in the editor, and not again when that is committed', async () => {
      const simulate = renderSimulated();

      expect(await screen.findByTestId('streamsProcessingFlyoutStepChanged')).toHaveTextContent(
        '100'
      );
      expect(simulate).toHaveBeenCalledTimes(1);

      // An editor that is only opened has nothing new to simulate.
      fireEvent.click(screen.getByTestId('streamsProcessingFlyoutStepTitle'));
      changePath('secret.token');

      await waitFor(() => expect(simulate).toHaveBeenCalledTimes(2));
      expect(operationsOf(simulate, 1)).toEqual([
        {
          name: 'operations',
          value: [{ location: 'attributes', path: 'secret.token', value: 'x', action: 'update' }],
        },
      ]);
      // Asking for the preview is not a submit: nothing is checked and no error is shown.
      expect(mockFetch).not.toHaveBeenCalled();

      fireEvent.click(screen.getByTestId('streamsProcessingFlyoutEditorSubmit'));
      await waitFor(() =>
        expect(screen.queryByTestId('streamsProcessingFlyoutEditor')).not.toBeInTheDocument()
      );
      await act(async () => {});

      // The list is now what the editor had, which the preview has the answer for.
      expect(simulate).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('streamsProcessingFlyoutStepChanged')).toHaveTextContent('100');
    });

    it('shows the output of the processor that is selected', async () => {
      const twoProcessors: Unit = {
        ...simulatedUnit,
        unit: {
          ...simulatedUnit.unit,
          processors: [setProcessor, { ...setProcessor, id: 'set-2' }],
          pipelines: [
            {
              ...simulatedUnit.unit.pipelines[0],
              config: [
                { name: 'sources', value: ['source'] },
                { name: 'processors', value: ['set-1', 'set-2'] },
                { name: 'destinations', value: ['es'] },
              ],
            },
          ],
        },
      };
      const client = createFixtureUnitPreviewClient({ scenario: 'records' });
      const simulate = jest.spyOn(client, 'simulate');
      mockSavedUnit.current = twoProcessors;
      mockStagedUnit.current = twoProcessors;
      renderFlyout({ initialCreate: false, client });

      // Both processors add a field, and the table has the fields of both.
      expect(
        await screen.findByRole('columnheader', { name: /preview\.step_2/ })
      ).toBeInTheDocument();
      expect(simulate.mock.calls[0][0].output_at).toBeUndefined();

      const [first, last] = screen.getAllByTestId('streamsProcessingFlyoutStepViewOutput');
      fireEvent.click(first);

      await waitFor(() => expect(simulate).toHaveBeenCalledTimes(2));
      expect(simulate.mock.calls[1][0].output_at).toEqual({ step: 0 });
      expect(await screen.findByTestId('streamsSimulatePreviewOutputAt')).toHaveTextContent(
        'processor 1 of 2'
      );
      expect(screen.queryByRole('columnheader', { name: /preview\.step_2/ })).toBeNull();
      expect(screen.getByRole('columnheader', { name: /preview\.step_1/ })).toBeInTheDocument();
      // The counts stay over all processors.
      expect(screen.getAllByTestId('streamsProcessingFlyoutStepChanged')).toHaveLength(2);
      expect(screen.getByTestId('streamsProcessingFlyoutStep-0')).toHaveAttribute('data-selected');

      // The last processor is the output of the node, so no step is asked for.
      fireEvent.click(last);
      expect(
        await screen.findByRole('columnheader', { name: /preview\.step_2/ })
      ).toBeInTheDocument();
      expect(screen.queryByTestId('streamsSimulatePreviewOutputAt')).toBeNull();
      expect(simulate).toHaveBeenCalledTimes(3);
      expect(simulate.mock.calls[2][0].output_at).toBeUndefined();

      // Selecting it off shows the same, which the preview has.
      fireEvent.click(last);
      await act(async () => {});
      expect(simulate).toHaveBeenCalledTimes(3);
    });

    it('does not offer the output of a processor when the service cannot simulate', async () => {
      const client = createFixtureUnitPreviewClient({
        scenario: 'records',
        simulate: 'notAvailable',
      });
      mockSavedUnit.current = simulatedUnit;
      mockStagedUnit.current = simulatedUnit;
      renderFlyout({ initialCreate: false, client });

      expect(await screen.findByTestId('streamsSimulatePreviewNotAvailable')).toBeInTheDocument();
      expect(screen.queryByTestId('streamsProcessingFlyoutStepViewOutput')).toBeNull();
    });

    it('keeps the last result while the editor has nothing that can run', async () => {
      const simulate = renderSimulated();
      await screen.findByTestId('streamsProcessingFlyoutStepChanged');

      fireEvent.click(screen.getByTestId('streamsProcessingFlyoutStepTitle'));
      fireEvent.change(screen.getByTestId('componentDefinitionFormLiteral-value'), {
        target: { value: '' },
      });

      expect(await screen.findByTestId('streamsSimulatePreviewKept')).toBeInTheDocument();
      expect(screen.getByRole('columnheader', { name: /Status/ })).toBeInTheDocument();
      expect(simulate).toHaveBeenCalledTimes(1);
    });

    it('simulates at once when a processor is deleted, and nothing for an empty list', async () => {
      const simulate = renderSimulated();
      await screen.findByTestId('streamsProcessingFlyoutStepChanged');

      fireEvent.click(screen.getByTestId('streamsProcessingFlyoutStepTitle'));
      mockOpenConfirm.mockResolvedValue(true);
      fireEvent.click(screen.getByTestId('streamsProcessingFlyoutEditorDelete'));

      await waitFor(() =>
        expect(screen.queryByRole('columnheader', { name: /Status/ })).not.toBeInTheDocument()
      );
      expect(screen.getByRole('columnheader', { name: /log\.body/ })).toBeInTheDocument();
      expect(simulate).toHaveBeenCalledTimes(1);
    });
  });
});
