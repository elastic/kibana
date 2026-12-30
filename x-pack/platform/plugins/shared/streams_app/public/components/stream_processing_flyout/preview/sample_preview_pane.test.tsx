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
import { cloneDeep } from 'lodash';
import type { SimulateFixtureScenario } from '../../../services/unit_preview_client/fixture_simulate';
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
import { SamplePreviewHarness } from './sample_preview_harness';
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

// Monaco does not lay out in jsdom. What the editor is given is what is checked here.
jest.mock('./record_diff_editor', () => ({
  RecordDiffEditor: ({ before, after }: { before: string; after: string }) => (
    <>
      <pre data-test-subj="diffBefore">{before}</pre>
      <pre data-test-subj="diffAfter">{after}</pre>
    </>
  ),
}));

// EuiDataGrid's render cost is largely fixed and can exceed the default 5s budget under parallel CI load.
jest.setTimeout(30_000);

type PaneProps = Partial<React.ComponentProps<typeof SamplePreviewHarness>>;

/** A fixture client that records its calls. */
const spyOnClient = (
  scenario: Parameters<typeof createFixtureUnitPreviewClient>[0]['scenario'],
  simulateScenario?: SimulateFixtureScenario
): { client: UnitPreviewClient; sample: jest.Mock; simulate: jest.Mock } => {
  const fixture = createFixtureUnitPreviewClient({ scenario, simulate: simulateScenario });
  const sample = jest.fn(fixture.sample);
  const simulate = jest.fn(fixture.simulate);
  return { client: { sample, simulate }, sample, simulate };
};

const renderPane = (
  scenario: Parameters<typeof createFixtureUnitPreviewClient>[0]['scenario'],
  props: PaneProps = {},
  simulateScenario?: SimulateFixtureScenario
) => {
  const { client, sample, simulate } = spyOnClient(scenario, simulateScenario);
  render(
    <EuiProvider>
      <I18nProvider>
        <UnitPreviewClientProvider client={client}>
          <SamplePreviewHarness
            unit={SAMPLE_PREVIEW_UNIT}
            slot={SAMPLE_PREVIEW_PIPELINE_SLOT}
            readOnly={false}
            {...props}
          />
        </UnitPreviewClientProvider>
      </I18nProvider>
    </EuiProvider>
  );
  return { sample, simulate };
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
          <UnitPreviewClientProvider
            client={{ ...createFixtureUnitPreviewClient({ scenario: 'noData' }), sample }}
          >
            <SamplePreviewHarness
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
            <SamplePreviewHarness
              unit={unit}
              slot={SAMPLE_PREVIEW_PIPELINE_SLOT}
              readOnly={false}
            />
          </UnitPreviewClientProvider>
        </I18nProvider>
      </EuiProvider>
    );
    const { rerender } = render(renderWith(SAMPLE_PREVIEW_UNIT));
    await waitFor(() => expect(sample).toHaveBeenCalledTimes(3));

    // The same unit in a new object, as every change of the map makes one: nothing to sample again.
    rerender(renderWith(cloneDeep(SAMPLE_PREVIEW_UNIT)));
    await screen.findByTestId('streamsSamplePreviewEmpty-noData');
    expect(sample).toHaveBeenCalledTimes(3);

    const changed = cloneDeep(SAMPLE_PREVIEW_UNIT);
    changed.unit.destinations[0].name = 'Renamed';
    rerender(renderWith(changed));

    await waitFor(() => expect(sample).toHaveBeenCalledTimes(6));
    expect(sample.mock.calls[5][0].unit.destinations[0].name).toBe('Renamed');
  });

  describe('with the processors of the node simulated', () => {
    // Docs and traces are left without data, so that one call is made: the one for logs.
    const LOGS_ONLY = { logs: 'records', docs: 'noData', traces: 'noData' } as const;

    it('sends the sampled records with the node and shows a status and the new fields first', async () => {
      const { simulate } = renderPane(LOGS_ONLY);

      expect(
        await screen.findByRole('columnheader', { name: /preview\.step_1/ })
      ).toBeInTheDocument();
      const headers = screen.getAllByRole('columnheader').map(({ textContent }) => textContent);
      expect(headers.findIndex((text) => text?.includes('Status'))).toBeLessThan(
        headers.findIndex((text) => text?.includes('preview.step_1'))
      );
      expect(simulate).toHaveBeenCalledTimes(1);
      const [request] = simulate.mock.calls[0];
      expect(request.node).toEqual({ pipeline: 'main' });
      expect(request.signal).toBe('logs');
      expect(request.records).toHaveLength(100);
      expect(request.output_at).toBeUndefined();
      expect(screen.queryByTestId('streamsSamplePreviewSimulating')).not.toBeInTheDocument();
    });

    it('does not show the sampled records before the first answer for them', async () => {
      const { simulate } = renderPane(LOGS_ONLY, {}, 'slow');

      await waitFor(() => expect(simulate).toHaveBeenCalledTimes(1));
      expect(screen.getByTestId('streamsSamplePreviewLoading')).toHaveTextContent(
        'Running the processors on the sampled records'
      );
      expect(screen.queryByTestId('streamsSamplePreviewTable')).not.toBeInTheDocument();
      // One spinner: the one of the pane.
      expect(screen.queryByTestId('streamsSamplePreviewSimulating')).not.toBeInTheDocument();
      expect(screen.getByTestId('streamsSamplePreviewCount')).toBeInTheDocument();
    });

    it('does not simulate a node without processors', async () => {
      const { simulate } = renderPane(LOGS_ONLY, { processors: [] });

      expect(await screen.findByRole('columnheader', { name: /log\.body/ })).toBeInTheDocument();
      expect(screen.queryByRole('columnheader', { name: /Status/ })).not.toBeInTheDocument();
      expect(simulate).not.toHaveBeenCalled();
    });

    it('says how many records an answer at its size limit has no output for', async () => {
      renderPane(LOGS_ONLY, {}, 'truncated');

      expect(await screen.findByTestId('streamsSimulatePreviewTruncated')).toHaveTextContent(
        '50 records are shown as sampled'
      );
    });

    it('shows the compile errors of the draft and keeps the sampled records', async () => {
      renderPane(LOGS_ONLY, {}, 'rejectedDraft');

      expect(
        await screen.findByTestId('streamsSimulatePreviewDiagnosticsInNode')
      ).toBeInTheDocument();
      expect(
        screen.queryByTestId('streamsSimulatePreviewDiagnosticsElsewhere')
      ).not.toBeInTheDocument();
      expect(screen.getByRole('columnheader', { name: /log\.body/ })).toBeInTheDocument();
    });

    it('offers to try again after a failure, and shows the answer of the next call', async () => {
      const { client, simulate } = spyOnClient(LOGS_ONLY);
      const failing = createFixtureUnitPreviewClient({ scenario: LOGS_ONLY, simulate: 'failed' });
      simulate.mockImplementationOnce(failing.simulate);
      render(
        <EuiProvider>
          <I18nProvider>
            <UnitPreviewClientProvider client={client}>
              <SamplePreviewHarness
                unit={SAMPLE_PREVIEW_UNIT}
                slot={SAMPLE_PREVIEW_PIPELINE_SLOT}
                readOnly={false}
              />
            </UnitPreviewClientProvider>
          </I18nProvider>
        </EuiProvider>
      );

      expect(await screen.findByTestId('streamsSimulatePreviewFailure-failed')).toBeInTheDocument();
      expect(screen.getByRole('columnheader', { name: /log\.body/ })).toBeInTheDocument();

      fireEvent.click(screen.getByTestId('streamsSimulatePreviewRetry'));

      expect(await screen.findByRole('columnheader', { name: /Status/ })).toBeInTheDocument();
      expect(screen.queryByTestId('streamsSimulatePreviewFailure-failed')).not.toBeInTheDocument();
      expect(simulate).toHaveBeenCalledTimes(2);
    });

    it.each<[SimulateFixtureScenario, string]>([
      ['tooLarge', 'streamsSimulatePreviewFailure-tooLarge'],
      ['refused', 'streamsSimulatePreviewFailure-refused'],
    ])('does not offer to repeat a call that answered %s', async (scenario, testSubject) => {
      renderPane(LOGS_ONLY, {}, scenario);

      expect(await screen.findByTestId(testSubject)).toBeInTheDocument();
      expect(screen.queryByTestId('streamsSimulatePreviewRetry')).not.toBeInTheDocument();
    });

    // Failing: See https://github.com/elastic/kibana/issues/312458
    describe.skip('the diff of a record', () => {
      const openRow = async (row: number) => {
        await screen.findByRole('columnheader', { name: /Status/ });
        fireEvent.click(await screen.findByRole('button', { name: `Select row ${row}` }));
      };

      it('opens from a row in place of the table, and goes back to the table as it was', async () => {
        const { simulate } = renderPane(LOGS_ONLY);
        await openRow(2);

        expect(screen.getByTestId('streamsRecordDiffPanel')).toBeInTheDocument();
        // The second record, as it was sampled and as it leaves the processors.
        const before = JSON.parse(screen.getByTestId('diffBefore').textContent ?? '');
        const after = JSON.parse(screen.getByTestId('diffAfter').textContent ?? '');
        const [request] = simulate.mock.calls[0];
        expect(before['log.body']).toBe(
          request.records[1].otlp.resourceLogs[0].scopeLogs[0].logRecords[0].body.stringValue
        );
        expect(before).not.toHaveProperty(['log.attributes["preview.step_1"]']);
        expect(after).toHaveProperty(['log.attributes["preview.step_1"]']);
        expect(after).not.toHaveProperty(['Status']);
        expect(screen.getByTestId('streamsRecordDiffSummary')).toHaveTextContent(
          /added, 1 changed/
        );
        // The table is not shown, and is still there.
        expect(screen.getByTestId('streamsSamplePreviewTable')).toHaveStyle('visibility: hidden');
        expect(screen.getByTestId('streamsAppPreviewDataGrid')).toBeInTheDocument();

        fireEvent.click(screen.getByTestId('streamsRecordDiffBack'));

        expect(screen.queryByTestId('streamsRecordDiffPanel')).not.toBeInTheDocument();
        expect(screen.getByTestId('streamsSamplePreviewTable')).toHaveStyle('visibility: visible');
        expect(simulate).toHaveBeenCalledTimes(1);
      });

      it('shows a dropped record as it was sampled, with the reason', async () => {
        renderPane(LOGS_ONLY, {}, 'dropped');
        await openRow(1);

        expect(screen.getByTestId('streamsRecordDiffNote')).toHaveTextContent(
          /^Processor \d+ dropped this record, so nothing leaves the processors/
        );
        expect(screen.queryByTestId('streamsRecordDiffSummary')).not.toBeInTheDocument();
        expect(screen.getByTestId('diffAfter').textContent).toBe(
          screen.getByTestId('diffBefore').textContent
        );
      });

      it('shows a record whose output was cut as it was sampled, with the reason', async () => {
        renderPane(LOGS_ONLY, {}, 'truncated');
        await openRow(100);

        expect(screen.getByTestId('streamsRecordDiffNote')).toHaveTextContent(
          'The preview reached its size limit before the output of this record'
        );
      });

      it('is not offered without an answer to compare the records with', async () => {
        renderPane(LOGS_ONLY, { processors: [] });

        expect(await screen.findByRole('columnheader', { name: /log\.body/ })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Select row 1' })).not.toBeInTheDocument();
      });

      it('closes when the records are sampled again', async () => {
        const { sample } = renderPane(LOGS_ONLY);
        await openRow(1);
        expect(screen.getByTestId('streamsRecordDiffPanel')).toBeInTheDocument();

        fireEvent.click(screen.getByTestId('streamsSamplePreviewRefresh'));

        await waitFor(() =>
          expect(screen.queryByTestId('streamsRecordDiffPanel')).not.toBeInTheDocument()
        );
        await waitFor(() => expect(sample).toHaveBeenCalledTimes(4));
        expect(await screen.findByRole('columnheader', { name: /Status/ })).toBeInTheDocument();
        expect(screen.queryByTestId('streamsRecordDiffPanel')).not.toBeInTheDocument();
      });
    });

    // Failing: See https://github.com/elastic/kibana/issues/312460
    describe.skip('the filter by status', () => {
      const statusesInTable = () =>
        new Set(
          screen
            .getAllByTestId(/^streamsSimulatePreviewStatus-/)
            .map((badge) => badge.getAttribute('data-test-subj'))
        );

      it('counts the records of each status and shows those of the one that is selected', async () => {
        renderPane(LOGS_ONLY, {}, 'dropped');
        await screen.findByRole('columnheader', { name: /Status/ });

        expect(screen.getByTestId('streamsRecordStatusFilter-all')).toHaveTextContent('All100');
        expect(screen.getByTestId('streamsRecordStatusFilter-parsed')).toHaveTextContent(
          'Parsed66'
        );
        expect(screen.getByTestId('streamsRecordStatusFilter-dropped')).toHaveTextContent(
          'Dropped34'
        );
        // A status that no record has is not offered.
        expect(screen.getByTestId('streamsRecordStatusFilter-failed')).toBeDisabled();
        expect(statusesInTable().size).toBe(2);

        fireEvent.click(screen.getByTestId('streamsRecordStatusFilter-dropped'));

        await waitFor(() =>
          expect(statusesInTable()).toEqual(new Set(['streamsSimulatePreviewStatus-dropped']))
        );
        // The columns stay, also those only the other records have a value for.
        expect(screen.getByRole('columnheader', { name: /preview\.step_1/ })).toBeInTheDocument();

        // Selecting it again shows all records.
        fireEvent.click(screen.getByTestId('streamsRecordStatusFilter-dropped'));

        await waitFor(() => expect(statusesInTable().size).toBe(2));
      });

      it('opens the diff of the record that the row shows', async () => {
        const { simulate } = renderPane(LOGS_ONLY, {}, 'dropped');
        await screen.findByRole('columnheader', { name: /Status/ });
        fireEvent.click(screen.getByTestId('streamsRecordStatusFilter-parsed'));
        await waitFor(() =>
          expect(
            screen.queryByTestId('streamsSimulatePreviewStatus-dropped')
          ).not.toBeInTheDocument()
        );

        // The first record was dropped, so the first row is the second record.
        fireEvent.click(await screen.findByRole('button', { name: 'Select row 1' }));

        const before = JSON.parse(screen.getByTestId('diffBefore').textContent ?? '');
        const [request] = simulate.mock.calls[0];
        expect(before['log.body']).toBe(
          request.records[1].otlp.resourceLogs[0].scopeLogs[0].logRecords[0].body.stringValue
        );
        expect(screen.getByTestId('streamsRecordDiffSummary')).toBeInTheDocument();
        // The filter is for the table, which the diff takes the place of.
        expect(screen.queryByTestId('streamsRecordStatusFilter')).not.toBeInTheDocument();

        fireEvent.click(screen.getByTestId('streamsRecordDiffBack'));

        expect(screen.getByTestId('streamsRecordStatusFilter-parsed')).toHaveAttribute(
          'aria-pressed',
          'true'
        );
      });

      it('is not there without an answer', async () => {
        renderPane(LOGS_ONLY, { processors: [] });

        expect(await screen.findByRole('columnheader', { name: /log\.body/ })).toBeInTheDocument();
        expect(screen.queryByTestId('streamsRecordStatusFilter')).not.toBeInTheDocument();
      });
    });

    it('keeps the samples and stops simulating when the service cannot simulate yet', async () => {
      const { sample, simulate } = renderPane(
        { logs: 'budget', docs: 'noData', traces: 'budget' },
        {},
        'notAvailable'
      );

      expect(await screen.findByTestId('streamsSimulatePreviewNotAvailable')).toBeInTheDocument();
      expect(screen.getByTestId('dataGridHeaderCell-log.body')).toBeInTheDocument();

      // Traces have records to simulate as well, and nothing is asked for them.
      fireEvent.click(screen.getByTestId('streamsSamplePreviewSignal-traces'));
      expect(await screen.findByTestId('dataGridHeaderCell-span.name')).toBeInTheDocument();
      expect(screen.getByTestId('streamsSimulatePreviewNotAvailable')).toBeInTheDocument();
      expect(simulate).toHaveBeenCalledTimes(1);

      // Sampling goes on.
      fireEvent.click(screen.getByTestId('streamsSamplePreviewRefresh'));
      await waitFor(() => expect(sample).toHaveBeenCalledTimes(4));
    });
  });
});
