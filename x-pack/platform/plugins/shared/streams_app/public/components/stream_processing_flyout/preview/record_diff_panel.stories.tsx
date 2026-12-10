/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { action } from '@storybook/addon-actions';
import type { Meta, StoryObj } from '@storybook/react';
import React from 'react';
import {
  RECORD_AFTER,
  pairRecords,
  type RecordPair,
} from '../../../services/unit_preview/simulate_results';
import {
  LOG_RECORDS,
  SPAN_RECORDS,
} from '../../../services/unit_preview_client/fixture_otlp_records';
import {
  createSimulateFixtureResponse,
  type SimulateFixtureScenario,
} from '../../../services/unit_preview_client/fixture_simulate';
import { RecordDiffPanel } from './record_diff_panel';
import { SAMPLE_PREVIEW_UNIT } from './sample_preview_fixtures';

const LOGS = LOG_RECORDS.slice(0, 12);
const SPANS = SPAN_RECORDS.slice(0, 12);

/** The records of the fixture with the answer of a scenario, as the pane pairs them. */
const pairsOf = (
  scenario: SimulateFixtureScenario,
  { signal = 'logs', sent }: { signal?: 'logs' | 'traces'; sent?: number } = {}
): RecordPair[] => {
  const sampled = signal === 'traces' ? SPANS : LOGS;
  return pairRecords(
    sampled,
    createSimulateFixtureResponse(scenario, {
      unit: SAMPLE_PREVIEW_UNIT.unit,
      node: { pipeline: 'main' },
      signal,
      records: sampled.slice(0, sent),
    })
  );
};

const [CHANGED] = pairsOf('changed');

interface RecordDiffPanelStoryProps {
  pair: RecordPair;
  signal?: 'logs' | 'traces';
}

/** The diff of one record at the size the preview pane gives it in the processing flyout. */
function RecordDiffPanelStory({ pair, signal = 'logs' }: RecordDiffPanelStoryProps) {
  return (
    <div style={{ inlineSize: 660, blockSize: 520 }}>
      <RecordDiffPanel pair={pair} signal={signal} onClose={action('close')} />
    </div>
  );
}

const meta: Meta<typeof RecordDiffPanelStory> = {
  title: 'streams/processing/RecordDiffPanel',
  component: RecordDiffPanelStory,
};

export default meta;

type Story = StoryObj<typeof RecordDiffPanelStory>;

/** A value written over and a field added by each processor. */
export const Changed: Story = {
  args: { pair: CHANGED },
};

export const RemovedField: Story = {
  args: { pair: pairsOf('removedField')[0] },
};

/** The paths of a span. Its events and links are numbers, as in the table. */
export const Span: Story = {
  args: { pair: pairsOf('changed', { signal: 'traces' })[0], signal: 'traces' },
};

/** The processor failed on the record, which carries on as it came. */
export const StepFailed: Story = {
  args: { pair: pairsOf('stepFailed')[1] },
};

/** The output is the record as it came. */
export const Unchanged: Story = {
  args: {
    pair: {
      ...CHANGED,
      after: { kind: RECORD_AFTER.output, item: CHANGED.record.otlp, itemCount: 1 },
    },
  },
};

/** A processor made several records of this one, and the diff is with the first. */
export const Split: Story = {
  args: {
    pair:
      CHANGED.after.kind === RECORD_AFTER.output
        ? { ...CHANGED, after: { ...CHANGED.after, itemCount: 3 } }
        : CHANGED,
  },
};

/** Without an output, the record is shown as it was sampled, with the reason. */
export const Dropped: Story = {
  args: { pair: pairsOf('dropped')[0] },
};

export const OutputCut: Story = {
  args: { pair: pairsOf('truncated')[LOGS.length - 1] },
};

export const NotSimulated: Story = {
  args: { pair: pairsOf('changed', { sent: 1 })[1] },
};
