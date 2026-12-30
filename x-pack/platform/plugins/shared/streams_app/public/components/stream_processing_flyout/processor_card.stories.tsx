/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { action } from '@storybook/addon-actions';
import type { Meta, StoryObj } from '@storybook/react';
import React from 'react';
import { summarizeSteps, type StepSummary } from '../../services/unit_preview/simulate_results';
import { LOG_RECORDS } from '../../services/unit_preview_client/fixture_otlp_records';
import {
  createSimulateFixtureResponse,
  readNodeProcessorIds,
  type SimulateFixtureScenario,
} from '../../services/unit_preview_client/fixture_simulate';
import { SAMPLE_PREVIEW_UNIT } from './preview/sample_preview_fixtures';
import { ProcessorCard } from './processor_card';
import type { ProcessingStep } from './state_management/processing_flyout_machine';

const STEP: ProcessingStep = {
  key: 'step-0',
  status: 'saved',
  processor: {
    id: 'parse',
    type: 'add_fields',
    supported_telemetry: ['logs'],
    config: [
      {
        name: 'fields',
        value: [{ action: 'upsert', location: 'attributes', name: 'team', value: 'core' }],
      },
    ],
  },
};

/** What the first processor of the node did in the answer of a fixture scenario. */
const resultOf = (scenario: SimulateFixtureScenario): StepSummary | undefined => {
  const request = {
    unit: SAMPLE_PREVIEW_UNIT.unit,
    node: { pipeline: 'main' },
    signal: 'logs' as const,
    records: LOG_RECORDS.slice(0, 40),
  };
  return summarizeSteps(
    createSimulateFixtureResponse(scenario, request),
    readNodeProcessorIds(request)
  )?.[0];
};

const SEVERAL_ERRORS: StepSummary = {
  counts: {
    changed: 22,
    unchanged: 0,
    skipped: 0,
    dropped: 0,
    failed: 18,
    not_run: 0,
    too_large: 0,
  },
  total: 40,
  fields: ['attributes["team"]'],
  problems: [
    {
      message: `failed to execute statement: set(attributes["team"], ParseJSON(body)): ${'unexpected end of JSON input at a position that is far into a body that is long; '.repeat(
        4
      )}the record is passed on as it was`,
      count: 12,
      effect: 'continued',
    },
    { message: 'attributes["team"] is not a string', count: 4, effect: 'continued' },
    { message: 'the batch could not be read', count: 2, effect: 'batch_dropped' },
  ],
};

interface ProcessorCardStoryProps {
  result?: StepSummary;
  isSelected?: boolean;
}

/** A processor card of the processing flyout, at the width the list has next to the preview. */
function ProcessorCardStory({ result, isSelected }: ProcessorCardStoryProps) {
  return (
    <div style={{ inlineSize: 420 }}>
      <ProcessorCard
        step={STEP}
        displayName="Add fields"
        diagnostics={[]}
        result={result}
        editable
        isFirst
        isLast
        isSelected={isSelected}
        onSelect={action('select')}
        onEdit={action('edit')}
        onDelete={action('delete')}
        onDuplicate={action('duplicate')}
        onMoveUp={action('moveUp')}
        onMoveDown={action('moveDown')}
      />
    </div>
  );
}

const meta: Meta<typeof ProcessorCardStory> = {
  title: 'streams/processing/ProcessorCard',
  component: ProcessorCardStory,
};

export default meta;

type Story = StoryObj<typeof ProcessorCardStory>;

/** Before the preview has an answer, or without a preview. */
export const WithoutResult: Story = {
  args: {},
};

export const Changed: Story = {
  args: { result: resultOf('changed') },
};

export const Skipped: Story = {
  args: { result: resultOf('skipped') },
};

/** The error most records hit, and how many records it was. */
export const StepFailed: Story = {
  args: { result: resultOf('stepFailed') },
};

export const BatchDropped: Story = {
  args: { result: resultOf('batchDropped') },
};

export const Dropped: Story = {
  args: { result: resultOf('dropped') },
};

export const RemovedField: Story = {
  args: { result: resultOf('removedField') },
};

/** The first version of the service: the same card, from an answer with less in it. */
export const FirstVersion: Story = {
  args: { result: resultOf('firstVersion') },
};

/** The counts are over the records the answer has, whether their output was cut or not. */
export const Truncated: Story = {
  args: { result: resultOf('truncated') },
};

/** The processor makes some records too large for the preview to keep their output. */
export const OutputTooLarge: Story = {
  args: { result: resultOf('outputTooLarge') },
};

/** The preview shows the records as they leave this processor. */
export const Selected: Story = {
  args: { result: resultOf('changed'), isSelected: true },
};

/** A long message is cut, and the errors after the first are behind a toggle. */
export const SeveralErrors: Story = {
  args: { result: SEVERAL_ERRORS },
};
