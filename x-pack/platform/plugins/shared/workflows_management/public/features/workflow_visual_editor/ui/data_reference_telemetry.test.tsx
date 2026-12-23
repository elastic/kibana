/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { I18nProvider } from '@kbn/i18n-react';
import { DataReferenceCatalogTree } from './data_reference_catalog_tree';
import { DataReferencePicker } from './data_reference_picker';
import type { DataReferenceCatalog } from '../lib/build_data_reference_catalog';
import type { GraphTelemetry } from '../model/graph_telemetry';
import { GraphTelemetryProvider } from '../model/graph_telemetry';
import { createMockGraphTelemetry } from '../model/graph_telemetry.mock';

jest.mock('../model/use_step_output_samples', () => ({
  useStepOutputSamples: () => ({ byStep: {}, isFullRunInProgress: false }),
}));
jest.mock('../../../shared/ui/step_icons/step_icon', () => ({
  StepIcon: () => <span data-test-subj="mocked-step-icon" />,
}));

const originLabel = 'Step · first';

const catalog: DataReferenceCatalog = {
  groups: [
    {
      id: 'triggers',
      title: 'Trigger event',
      description: "Data from this workflow's trigger.",
      items: [
        {
          path: 'event.secret_field',
          label: 'secret_field',
          typeLabel: 'string',
          drillable: false,
          originLabel: 'Trigger',
        },
      ],
    },
    {
      id: 'steps',
      title: 'Steps',
      description: 'Earlier steps',
      items: [
        {
          path: 'steps.first.output',
          label: 'first',
          typeLabel: 'object',
          drillable: true,
          isEntity: true,
          stepName: 'first',
          originLabel,
          children: [
            {
              path: 'steps.first.output.status',
              label: 'status',
              typeLabel: 'string',
              drillable: false,
              originLabel,
            },
          ],
        },
      ],
    },
  ],
};

const withReporter = (reporter: GraphTelemetry, children: React.ReactNode) => (
  <I18nProvider>
    <GraphTelemetryProvider value={reporter}>{children}</GraphTelemetryProvider>
  </I18nProvider>
);

describe('inserting a data reference reports where it came from', () => {
  let reporter: jest.Mocked<GraphTelemetry>;

  beforeEach(() => {
    reporter = createMockGraphTelemetry();
  });

  it('reports the picker, with the path (it is bucketed by the reporter, not here)', () => {
    render(
      withReporter(
        reporter,
        <DataReferencePicker
          catalog={catalog}
          isOpen
          onClose={jest.fn()}
          onInsert={jest.fn()}
          input={<input data-test-subj="anchor" />}
        />
      )
    );

    fireEvent.click(screen.getByTestId('workflowDataReferenceRow-event.secret_field'));

    expect(reporter.reportDataReferenceInserted).toHaveBeenCalledTimes(1);
    expect(reporter.reportDataReferenceInserted).toHaveBeenCalledWith({
      source: 'picker',
      surface: 'inline',
      path: 'event.secret_field',
    });
  });

  it('reports the typeahead as its own source', () => {
    render(
      withReporter(
        reporter,
        <DataReferencePicker
          catalog={catalog}
          isOpen
          onClose={jest.fn()}
          onInsert={jest.fn()}
          typeahead={{ query: '', keyHandlerRef: { current: null } }}
          input={<input data-test-subj="anchor" />}
        />
      )
    );

    fireEvent.click(screen.getByTestId('workflowDataReferenceRow-event.secret_field'));

    expect(reporter.reportDataReferenceInserted).toHaveBeenCalledTimes(1);
    expect(reporter.reportDataReferenceInserted).toHaveBeenCalledWith({
      source: 'typeahead',
      surface: 'inline',
      path: 'event.secret_field',
    });
  });

  it('does not report opening or drilling into a group, only an insertion', () => {
    render(
      withReporter(
        reporter,
        <DataReferencePicker
          catalog={catalog}
          isOpen
          onClose={jest.fn()}
          onInsert={jest.fn()}
          input={<input data-test-subj="anchor" />}
        />
      )
    );

    fireEvent.click(screen.getByTestId('workflowDataReferenceRow-steps.first.output'));

    expect(reporter.reportDataReferenceInserted).not.toHaveBeenCalled();
  });

  it('reports the tree, and not the expanding of a step in it', () => {
    render(
      withReporter(reporter, <DataReferenceCatalogTree catalog={catalog} onInsert={jest.fn()} />)
    );

    fireEvent.click(screen.getByTestId('workflowDataReferenceTreeRow-entity:steps.first.output'));
    expect(reporter.reportDataReferenceInserted).not.toHaveBeenCalled();

    const rows = screen.getAllByTestId(/^workflowDataReferenceTreeRow-/);
    const leaf = rows.find((row) => row.textContent?.includes('status'));
    if (!leaf) throw new Error('No leaf row for status');
    fireEvent.click(leaf);

    expect(reporter.reportDataReferenceInserted).toHaveBeenCalledTimes(1);
    expect(reporter.reportDataReferenceInserted).toHaveBeenCalledWith({
      source: 'tree',
      surface: 'expanded',
      path: 'steps.first.output.status',
    });
  });

  it('reports nothing where there is no editable graph editor', () => {
    const onInsert = jest.fn();
    render(
      <I18nProvider>
        <DataReferencePicker
          catalog={catalog}
          isOpen
          onClose={jest.fn()}
          onInsert={onInsert}
          input={<input data-test-subj="anchor" />}
        />
      </I18nProvider>
    );

    fireEvent.click(screen.getByTestId('workflowDataReferenceRow-event.secret_field'));

    expect(onInsert).toHaveBeenCalled();
    expect(reporter.reportDataReferenceInserted).not.toHaveBeenCalled();
  });
});
