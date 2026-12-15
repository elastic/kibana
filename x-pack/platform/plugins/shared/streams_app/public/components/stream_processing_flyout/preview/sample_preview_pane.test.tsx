/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import {
  createFixtureUnitPreviewClient,
  type SampleFixtureScenario,
} from '../../../services/unit_preview_client/fixture_unit_preview_client';
import type { UnitPreviewClient } from '../../../services/unit_preview_client/types';
import {
  SAMPLE_PREVIEW_METRICS_UNIT,
  SAMPLE_PREVIEW_PIPELINE_SLOT,
  SAMPLE_PREVIEW_ROUTE_SLOT,
  SAMPLE_PREVIEW_UNCONNECTED_SLOT,
  SAMPLE_PREVIEW_UNIT,
} from './sample_preview_fixtures';
import { SamplePreviewPane } from './sample_preview_pane';
import { UnitPreviewClientProvider } from './unit_preview_client_provider';

const mockKibana = {
  core: {},
  dependencies: { start: { share: {}, fieldFormats: {}, data: { dataViews: {} } } },
};

jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: () => mockKibana,
}));

// EuiDataGrid relies on ColumnHeaderTruncateContainer which imports from kbn-unified-data-table.
// Provide a lightweight stub so the module resolves without loading the full package.
jest.mock('@kbn/unified-data-table/src/components/column_header_truncate_container', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

// EuiDataGrid's render cost is largely fixed and can exceed the default 5s budget under parallel CI load.
jest.setTimeout(30_000);

type PaneProps = Partial<React.ComponentProps<typeof SamplePreviewPane>>;

/** A fixture client that records its calls. */
const spyOnClient = (
  scenario: Parameters<typeof createFixtureUnitPreviewClient>[0]['scenario']
): { client: UnitPreviewClient; sample: jest.Mock } => {
  const fixture = createFixtureUnitPreviewClient({ scenario });
  const sample = jest.fn(fixture.sample);
  return { client: { sample }, sample };
};

const renderPane = (
  scenario: Parameters<typeof createFixtureUnitPreviewClient>[0]['scenario'],
  props: PaneProps = {}
) => {
  const { client, sample } = spyOnClient(scenario);
  render(
    <EuiProvider>
      <I18nProvider>
        <UnitPreviewClientProvider client={client}>
          <SamplePreviewPane
            unit={SAMPLE_PREVIEW_UNIT}
            slot={SAMPLE_PREVIEW_PIPELINE_SLOT}
            readOnly={false}
            {...props}
          />
        </UnitPreviewClientProvider>
      </I18nProvider>
    </EuiProvider>
  );
  return { sample };
};

const signalsOf = (sample: jest.Mock) => sample.mock.calls.map(([request]) => request.signal);

describe('SamplePreviewPane', () => {
  it('shows the sampled records of the first signal, with their OTTL paths as columns', async () => {
    const { sample } = renderPane('records');

    expect(await screen.findByTestId('streamsSamplePreviewTable')).toBeInTheDocument();
    expect(screen.getByTestId('streamsSamplePreviewCount')).toHaveTextContent(
      '100 records, 2,340 scanned'
    );
    await waitFor(() =>
      expect(screen.getByRole('columnheader', { name: /log\.body/ })).toBeInTheDocument()
    );
    expect(screen.getByTestId('streamsSamplePreviewProblems')).toHaveTextContent('12 records');
    // One call per signal the pane shows, and none for metrics.
    await waitFor(() => expect(signalsOf(sample)).toEqual(['logs', 'docs', 'traces']));
  });

  it('sends the unit as save does and addresses the node', async () => {
    const { sample } = renderPane('noData', { slot: SAMPLE_PREVIEW_ROUTE_SLOT });

    await screen.findByTestId('streamsSamplePreviewEmpty-noData');
    const [request] = sample.mock.calls[0];
    expect(request.node).toEqual({ pipeline: 'main', route: 0 });
    // The route without a destination is not sent.
    expect(request.unit.pipelines[0].config).toContainEqual({
      name: 'routes',
      value: [
        { when: 'severity_number >= 17', destinations: ['es'], processors: ['redact'] },
        { destinations: ['es'] },
      ],
    });
  });

  it('switches between the signals without a new call', async () => {
    const { sample } = renderPane({ logs: 'records', docs: 'records', traces: 'noData' });

    await screen.findByTestId('streamsSamplePreviewTable');
    await waitFor(() => expect(sample).toHaveBeenCalledTimes(3));

    fireEvent.click(screen.getByTestId('streamsSamplePreviewSignal-traces'));
    expect(await screen.findByTestId('streamsSamplePreviewEmpty-noData')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('streamsSamplePreviewSignal-metrics'));
    expect(screen.getByTestId('streamsSamplePreviewEmpty-unsupported')).toBeInTheDocument();
    expect(screen.getByTestId('streamsSamplePreviewRefresh')).toBeDisabled();
    expect(sample).toHaveBeenCalledTimes(3);
  });

  it('shows the columns of a signal after a column of another one was hidden', async () => {
    renderPane('budget');

    fireEvent.click(await screen.findByTestId('dataGridHeaderCellActionButton-log.severity_text'));
    const actions = await screen.findByTestId('dataGridHeaderCellActionGroup-log.severity_text');
    fireEvent.click(within(actions).getByText('Hide column'));
    await waitFor(() =>
      expect(screen.queryByTestId('dataGridHeaderCell-log.severity_text')).not.toBeInTheDocument()
    );

    fireEvent.click(screen.getByTestId('streamsSamplePreviewSignal-traces'));

    expect(await screen.findByTestId('dataGridHeaderCell-span.name')).toBeInTheDocument();
  });

  it('shows the errors on the way when no record arrives', async () => {
    const sample = jest.fn(async () => ({
      records: [],
      scanned: 500,
      elsewhere: [],
      problems: [
        {
          pipeline: 'main',
          effect: 'batch_dropped' as const,
          message: 'ParseJSON(log.body): invalid character',
          count: 500,
        },
      ],
      reason: 'exhausted' as const,
    }));
    render(
      <EuiProvider>
        <I18nProvider>
          <UnitPreviewClientProvider client={{ sample }}>
            <SamplePreviewPane
              unit={SAMPLE_PREVIEW_UNIT}
              slot={SAMPLE_PREVIEW_PIPELINE_SLOT}
              readOnly={false}
            />
          </UnitPreviewClientProvider>
        </I18nProvider>
      </EuiProvider>
    );

    expect(await screen.findByTestId('streamsSamplePreviewEmpty-elsewhere')).toBeInTheDocument();
    expect(screen.getByTestId('streamsSamplePreviewProblems')).toHaveTextContent(
      'ParseJSON(log.body): invalid character (500 records, the batch was dropped)'
    );
  });

  it('hides the switcher for a node with one signal', () => {
    renderPane('records', { unit: SAMPLE_PREVIEW_METRICS_UNIT });

    expect(screen.getByTestId('streamsSamplePreviewEmpty-unsupported')).toBeInTheDocument();
    expect(screen.queryByTestId('streamsSamplePreviewSignalSwitcher')).not.toBeInTheDocument();
  });

  it('samples the selected signal again on refresh', async () => {
    const { sample } = renderPane('noData');

    await screen.findByTestId('streamsSamplePreviewEmpty-noData');
    await waitFor(() => expect(sample).toHaveBeenCalledTimes(3));

    fireEvent.click(screen.getByTestId('streamsSamplePreviewRefresh'));

    await waitFor(() => expect(signalsOf(sample)).toEqual(['logs', 'docs', 'traces', 'logs']));
  });

  it('marks a sample that stopped at the budget as partial', async () => {
    renderPane('budget');

    expect(await screen.findByTestId('streamsSamplePreviewPartial')).toBeInTheDocument();
    expect(screen.getByTestId('streamsSamplePreviewCount')).toHaveTextContent(
      '7 records, 48,200 scanned'
    );
  });

  it('does not call for a node that is not in the unit as sent', () => {
    const { sample } = renderPane('records', { slot: SAMPLE_PREVIEW_UNCONNECTED_SLOT });

    expect(screen.getByTestId('streamsSamplePreviewEmpty-notConnected')).toBeInTheDocument();
    expect(screen.getByTestId('streamsSamplePreviewRefresh')).toBeDisabled();
    expect(sample).not.toHaveBeenCalled();
  });

  it('does not call for a user who may not manage the unit, and says why', () => {
    const { sample } = renderPane('records', { readOnly: true });

    expect(screen.getByTestId('streamsSamplePreviewEmpty-cannotSample')).toBeInTheDocument();
    expect(screen.queryByTestId('streamsSamplePreviewSignalSwitcher')).not.toBeInTheDocument();
    expect(sample).not.toHaveBeenCalled();
  });

  it('says where the records went when none reach the node', async () => {
    renderPane('exhaustedElsewhere');

    const list = await screen.findByTestId('streamsSamplePreviewElsewhereList');
    expect(within(list).getByText('1,800 records went to route 2 of main')).toBeInTheDocument();
    expect(
      within(list).getByText('400 records were discarded, because no route matched')
    ).toBeInTheDocument();
  });

  it('shows the compile errors of this node apart from those of the rest of the unit', async () => {
    renderPane('rejectedDraftInNode');

    const inNode = await screen.findByTestId('streamsSamplePreviewDiagnosticsInNode');
    expect(inNode).toHaveTextContent('unexpected token "=="');
    expect(
      screen.queryByTestId('streamsSamplePreviewDiagnosticsElsewhere')
    ).not.toBeInTheDocument();
  });

  it('shows the compile errors of other parts of the unit as such', async () => {
    renderPane('rejectedDraftElsewhere');

    const elsewhere = await screen.findByTestId('streamsSamplePreviewDiagnosticsElsewhere');
    expect(elsewhere).toHaveTextContent('index is required when mode is fixed');
    expect(screen.queryByTestId('streamsSamplePreviewDiagnosticsInNode')).not.toBeInTheDocument();
  });

  it('shows the reason the service gave for a refused request', async () => {
    renderPane('refused');

    expect(await screen.findByTestId('streamsSamplePreviewEmpty-refused')).toHaveTextContent(
      'node main does not carry the signal traces'
    );
  });

  it.each<[SampleFixtureScenario, string]>([
    ['notAvailable', 'streamsSamplePreviewEmpty-notAvailable'],
    ['notConfigured', 'streamsSamplePreviewEmpty-notConfigured'],
  ])('stops calling after %s', async (scenario, testSubject) => {
    const { sample } = renderPane(scenario);

    expect(await screen.findByTestId(testSubject)).toBeInTheDocument();
    expect(screen.queryByTestId('streamsSamplePreviewRetry')).not.toBeInTheDocument();
    expect(screen.getByTestId('streamsSamplePreviewRefresh')).toBeDisabled();

    fireEvent.click(screen.getByTestId('streamsSamplePreviewSignal-traces'));
    expect(await screen.findByTestId(testSubject)).toBeInTheDocument();
    expect(sample).toHaveBeenCalledTimes(1);
  });

  it('offers to try again after a failure', async () => {
    const { sample } = renderPane({ logs: 'failed', docs: 'noData', traces: 'noData' });

    expect(await screen.findByTestId('streamsSamplePreviewEmpty-failed')).toHaveTextContent(
      'context deadline exceeded'
    );
    await waitFor(() => expect(sample).toHaveBeenCalledTimes(3));

    fireEvent.click(screen.getByTestId('streamsSamplePreviewRetry'));

    await waitFor(() => expect(signalsOf(sample)).toEqual(['logs', 'docs', 'traces', 'logs']));
  });

  it('samples again when the staged unit changes', async () => {
    const { client, sample } = spyOnClient('noData');
    const renderWith = (unit: typeof SAMPLE_PREVIEW_UNIT) => (
      <EuiProvider>
        <I18nProvider>
          <UnitPreviewClientProvider client={client}>
            <SamplePreviewPane unit={unit} slot={SAMPLE_PREVIEW_PIPELINE_SLOT} readOnly={false} />
          </UnitPreviewClientProvider>
        </I18nProvider>
      </EuiProvider>
    );
    const { rerender } = render(renderWith(SAMPLE_PREVIEW_UNIT));
    await waitFor(() => expect(sample).toHaveBeenCalledTimes(3));

    rerender(renderWith({ ...SAMPLE_PREVIEW_UNIT }));

    await waitFor(() => expect(sample).toHaveBeenCalledTimes(6));
  });
});
