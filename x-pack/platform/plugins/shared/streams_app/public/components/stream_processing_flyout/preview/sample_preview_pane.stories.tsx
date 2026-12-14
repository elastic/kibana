/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Meta, StoryObj } from '@storybook/react';
import React, { useMemo } from 'react';
import type { UnitPreviewSignal } from '@kbn/streams-plugin/common';
import type { ProcessingNodeRef } from '../../../services/unit_graph';
import type { Unit } from '../../../services/unit_repository';
import {
  createFixtureUnitPreviewClient,
  type SampleFixtureScenario,
} from '../../../services/unit_preview_client/fixture_unit_preview_client';
import {
  SAMPLE_PREVIEW_METRICS_UNIT,
  SAMPLE_PREVIEW_PIPELINE_SLOT,
  SAMPLE_PREVIEW_ROUTE_SLOT,
  SAMPLE_PREVIEW_UNCONNECTED_SLOT,
  SAMPLE_PREVIEW_UNIT,
} from './sample_preview_fixtures';
import { SamplePreviewPane } from './sample_preview_pane';
import { UnitPreviewClientProvider } from './unit_preview_client_provider';

interface SamplePreviewPaneStoryProps {
  scenario: SampleFixtureScenario | Partial<Record<UnitPreviewSignal, SampleFixtureScenario>>;
  unit?: Unit;
  slot?: ProcessingNodeRef;
  readOnly?: boolean;
}

/**
 * The preview pane as the processing flyout shows it, at the width it has there, with the answers
 * of a fixture scenario. The calls go through the real state machine, so the pane goes through
 * the same states as in the flyout.
 */
function SamplePreviewPaneStory({
  scenario,
  unit = SAMPLE_PREVIEW_UNIT,
  slot = SAMPLE_PREVIEW_PIPELINE_SLOT,
  readOnly = false,
}: SamplePreviewPaneStoryProps) {
  const client = useMemo(() => createFixtureUnitPreviewClient({ scenario }), [scenario]);

  return (
    <UnitPreviewClientProvider client={client}>
      <div style={{ inlineSize: 700, blockSize: 640 }}>
        <SamplePreviewPane unit={unit} slot={slot} readOnly={readOnly} />
      </div>
    </UnitPreviewClientProvider>
  );
}

const meta: Meta<typeof SamplePreviewPaneStory> = {
  title: 'streams/processing/SamplePreviewPane',
  component: SamplePreviewPaneStory,
};

export default meta;

type Story = StoryObj<typeof SamplePreviewPaneStory>;

/** Logs, documents and traces with records. Metrics are in the switcher and not shown yet. */
export const Records: Story = {
  args: { scenario: 'records' },
};

/** The processing of a route: the records that match the route. */
export const RouteNode: Story = {
  args: { scenario: 'records', slot: SAMPLE_PREVIEW_ROUTE_SLOT },
};

/** One call per signal: logs with records next to traces without data. */
export const RecordsAndNoDataBySignal: Story = {
  args: { scenario: { logs: 'records', docs: 'budget', traces: 'noData' } },
};

/** The read stopped before a full sample was found. */
export const Partial: Story = {
  args: { scenario: 'budget' },
};

export const MetricsNotSupported: Story = {
  args: { scenario: 'records', unit: SAMPLE_PREVIEW_METRICS_UNIT },
};

/** A route without a destination is not in the unit that save sends, so nothing is called. */
export const NotConnected: Story = {
  args: { scenario: 'records', slot: SAMPLE_PREVIEW_UNCONNECTED_SLOT },
};

/** A user who may not manage the unit: nothing is called. */
export const ReadOnly: Story = {
  args: { scenario: 'records', readOnly: true },
};

export const NotProvisioned: Story = {
  args: { scenario: 'notProvisioned' },
};

export const NoData: Story = {
  args: { scenario: 'noData' },
};

/** Records arrive, and the draft sends them all somewhere else. */
export const AllElsewhere: Story = {
  args: { scenario: 'exhaustedElsewhere' },
};

/** The draft does not compile, and the error is in a processor of this node. */
export const RejectedDraftInNode: Story = {
  args: { scenario: 'rejectedDraftInNode' },
};

/** The draft does not compile, and the error is in another part of the unit. */
export const RejectedDraftElsewhere: Story = {
  args: { scenario: 'rejectedDraftElsewhere' },
};

export const Refused: Story = {
  args: { scenario: 'refused' },
};

export const Forbidden: Story = {
  args: { scenario: 'forbidden' },
};

export const NotFound: Story = {
  args: { scenario: 'notFound' },
};

export const TooLarge: Story = {
  args: { scenario: 'tooLarge' },
};

/** A 429 is tried again once, and here the second call answers. */
export const Busy: Story = {
  args: { scenario: 'busy' },
};

/** A 501: the preview stops asking until the page is loaded again. */
export const NotAvailable: Story = {
  args: { scenario: 'notAvailable' },
};

/** A 503: the preview stops asking until the page is loaded again. */
export const NotConfigured: Story = {
  args: { scenario: 'notConfigured' },
};

export const Failed: Story = {
  args: { scenario: 'failed' },
};

export const Slow: Story = {
  args: { scenario: 'slow' },
};
