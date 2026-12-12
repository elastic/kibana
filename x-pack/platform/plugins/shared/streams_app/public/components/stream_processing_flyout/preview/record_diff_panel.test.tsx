/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { fireEvent, render, screen } from '@testing-library/react';
import { pairRecords, type RecordPair } from '../../../services/unit_preview/simulate_results';
import { LOG_RECORDS } from '../../../services/unit_preview_client/fixture_otlp_records';
import {
  createSimulateFixtureResponse,
  readNodeProcessorIds,
  type SimulateFixtureScenario,
} from '../../../services/unit_preview_client/fixture_simulate';
import { RecordDiffPanel } from './record_diff_panel';
import { SAMPLE_PREVIEW_UNIT } from './sample_preview_fixtures';

// Monaco does not lay out in jsdom. What the editor is given is what is checked here.
jest.mock('./record_diff_editor', () => ({
  RecordDiffEditor: ({ before, after }: { before: string; after: string }) => (
    <>
      <pre data-test-subj="diffBefore">{before}</pre>
      <pre data-test-subj="diffAfter">{after}</pre>
    </>
  ),
}));

const RECORDS = LOG_RECORDS.slice(0, 12);
const REQUEST = {
  unit: SAMPLE_PREVIEW_UNIT.unit,
  node: { pipeline: 'main' },
  signal: 'logs' as const,
  records: RECORDS,
};
const STEP_COUNT = readNodeProcessorIds(REQUEST).length;

const pairsOf = (scenario: SimulateFixtureScenario, sent = RECORDS): RecordPair[] =>
  pairRecords(RECORDS, createSimulateFixtureResponse(scenario, { ...REQUEST, records: sent }));

const renderPanel = (pair: RecordPair) => {
  const onClose = jest.fn();
  render(
    <EuiProvider>
      <RecordDiffPanel pair={pair} signal="logs" onClose={onClose} />
    </EuiProvider>
  );
  return { onClose };
};

const sides = () => ({
  before: JSON.parse(screen.getByTestId('diffBefore').textContent ?? ''),
  after: JSON.parse(screen.getByTestId('diffAfter').textContent ?? ''),
});

describe('RecordDiffPanel', () => {
  it('shows the sampled record before and the output after, with how many fields differ', () => {
    renderPanel(pairsOf('changed')[0]);

    const { before, after } = sides();
    expect(before).not.toHaveProperty(['log.attributes["preview.step_1"]']);
    expect(after).toHaveProperty(['log.attributes["preview.step_1"]']);
    expect(Object.keys(before)).toEqual([...Object.keys(before)].sort());
    expect(Object.keys(after)).toEqual([...Object.keys(after)].sort());
    expect(screen.getByTestId('streamsRecordDiffSummary')).toHaveTextContent(
      `${STEP_COUNT} ${STEP_COUNT === 1 ? 'field' : 'fields'} added, 1 changed, 0 removed`
    );
    expect(screen.getByTestId('streamsSimulatePreviewStatus-parsed')).toBeInTheDocument();
    expect(screen.queryByTestId('streamsRecordDiffNote')).not.toBeInTheDocument();
  });

  it('counts a field a processor removed', () => {
    renderPanel(pairsOf('removedField')[0]);

    expect(screen.getByTestId('streamsRecordDiffSummary')).toHaveTextContent(
      '0 changed, 1 removed'
    );
  });

  it('says so when the processors left the record as it was', () => {
    const [pair] = pairsOf('changed');
    renderPanel({ ...pair, after: { kind: 'output', item: pair.record.otlp, itemCount: 1 } });

    expect(screen.getByTestId('streamsRecordDiffSummary')).toHaveTextContent(
      'The processors did not change this record'
    );
    expect(sides().after).toEqual(sides().before);
  });

  it('says that the first of several records is shown when a processor split the record', () => {
    const [pair] = pairsOf('changed');
    renderPanel({ ...pair, after: { kind: 'output', item: pair.record.otlp, itemCount: 3 } });

    expect(screen.getByTestId('streamsRecordDiffNote')).toHaveTextContent(
      'The processors made 3 records of this one. The first is shown.'
    );
  });

  it('says which processor failed on the record and why, when the record went on', () => {
    const pair = pairsOf('stepFailed')[1];
    renderPanel(pair);

    const failures = screen.getAllByTestId('streamsRecordDiffFailure');
    expect(failures).toHaveLength(pair.failures.length);
    const [{ step, problems }] = pair.failures;
    expect(failures[0]).toHaveTextContent(
      `Processor ${step + 1} failed on this record, processing continued`
    );
    expect(failures[0]).toHaveTextContent(problems[0].message);
    expect(screen.getByTestId('streamsRecordDiffSummary')).toBeInTheDocument();
  });

  it('keeps the failures in a region of their own that scrolls, so the diff keeps its height', () => {
    const [pair] = pairsOf('changed');
    const problems = [{ message: 'boom', effect: 'continued' as const }];
    renderPanel({
      ...pair,
      failures: [0, 1, 2].map((step) => ({ step, problems })),
    });

    const region = screen.getByTestId('streamsRecordDiffFailures');
    expect(region).toHaveStyle({ 'max-block-size': '40%', 'overflow-y': 'auto' });
    expect(region).toHaveAccessibleName('Processors that failed on this record');
    expect(screen.getAllByTestId('streamsRecordDiffFailure')).toHaveLength(3);
    expect(region).toContainElement(screen.getAllByTestId('streamsRecordDiffFailure')[2]);
  });

  it('says which processor failed on a record whose batch was dropped', () => {
    const pair = pairsOf('batchDropped')[2];
    renderPanel(pair);

    expect(screen.getByTestId('streamsRecordDiffFailure')).toHaveTextContent(
      `Processor ${pair.failures[0].step + 1} failed on this record, the batch was dropped`
    );
    expect(screen.getByTestId('streamsRecordDiffFailure')).toHaveTextContent(
      pair.failures[0].problems[0].message
    );
    expect(screen.getByTestId('streamsSimulatePreviewStatus-failed')).toBeInTheDocument();
  });

  it('names the processor that failed when the answer does not say why', () => {
    const [pair] = pairsOf('changed');
    renderPanel({ ...pair, failures: [{ step: 1, problems: [] }] });

    expect(screen.getByTestId('streamsRecordDiffFailure')).toHaveTextContent(
      'Processor 2 failed on this record'
    );
  });

  it('names the processor that dropped the record', () => {
    const [pair] = pairsOf('dropped');
    renderPanel(pair);

    expect(pair.droppedAt).toBeDefined();
    expect(screen.getByTestId('streamsRecordDiffNote')).toHaveTextContent(
      `Processor ${(pair.droppedAt ?? 0) + 1} dropped this record`
    );
  });

  it('does not name a processor for a record that was lost with its batch', () => {
    renderPanel(pairsOf('batchDropped')[2]);

    expect(screen.getByTestId('streamsRecordDiffNote')).toHaveTextContent(
      'A processor dropped this record'
    );
  });

  it('shows no failure for a record that no processor failed on', () => {
    renderPanel(pairsOf('changed')[0]);

    expect(screen.queryByTestId('streamsRecordDiffFailure')).not.toBeInTheDocument();
  });

  it.each<[string, () => RecordPair, string, string | undefined]>([
    [
      'was dropped',
      () => pairsOf('dropped')[0],
      'dropped this record, so nothing leaves the processors',
      'streamsSimulatePreviewStatus-dropped',
    ],
    [
      'has an output the answer was cut before',
      () => pairsOf('truncated')[RECORDS.length - 1],
      'The preview reached its size limit before the output of this record',
      'streamsSimulatePreviewStatus-parsed',
    ],
    [
      'has an output that was too large',
      () => pairsOf('outputTooLarge')[2],
      'The output of this record was too large to preview',
      'streamsSimulatePreviewStatus-parsed',
    ],
    [
      'has no output in an answer that was not cut',
      () => pairsOf('noOutput')[0],
      'The preview service did not return this record as the processors leave it',
      'streamsSimulatePreviewStatus-parsed',
    ],
    [
      'was not simulated',
      () => pairsOf('changed', RECORDS.slice(0, 1))[1],
      'This record was not simulated',
      undefined,
    ],
  ])(
    'shows a record that %s as it was sampled, with the reason and no count of changes',
    (_, getPair, note, status) => {
      renderPanel(getPair());

      expect(screen.getByTestId('streamsRecordDiffNote')).toHaveTextContent(note);
      expect(screen.getByTestId('streamsRecordDiffNote')).toHaveTextContent(
        'It is shown as it was sampled.'
      );
      expect(screen.queryByTestId('streamsRecordDiffSummary')).not.toBeInTheDocument();
      expect(sides().after).toEqual(sides().before);
      expect(Object.keys(sides().before)).toContain('log.body');
      if (status) {
        expect(screen.getByTestId(status)).toBeInTheDocument();
      } else {
        expect(screen.queryByTestId(/^streamsSimulatePreviewStatus-/)).not.toBeInTheDocument();
      }
    }
  );

  it('takes the focus to the way back, and goes back', () => {
    const { onClose } = renderPanel(pairsOf('changed')[0]);
    const back = screen.getByTestId('streamsRecordDiffBack');

    expect(back).toHaveFocus();
    fireEvent.click(back);

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
