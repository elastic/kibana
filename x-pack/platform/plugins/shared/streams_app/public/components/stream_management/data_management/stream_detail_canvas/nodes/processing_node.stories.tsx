/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Meta, StoryObj } from '@storybook/react';
import React, { useMemo } from 'react';
import { ReactFlowProvider, type NodeProps } from '@xyflow/react';
import { StoryAwaitingActivityContext } from '../../../../../../.storybook/mock_use_is_awaiting_activity';
import { StoryUnitContext } from '../../../../../../.storybook/mock_canvas_state';
import { PROCESSING_SLOT_KIND } from '../../../../../services/unit_graph';
import type { Unit } from '../../../../../services/unit_repository';
import {
  createFixtureUnitHealthClient,
  type HealthFixtureScenario,
} from '../../../../../services/unit_health_client/fixture_unit_health_client';
import {
  createFixtureUnitStatsClient,
  type StatsFixtureScenario,
} from '../../../../../services/unit_stats_client/fixture_unit_stats_client';
import { StatsManagerProvider } from '../../../../unit_stats/state_management/use_stats_manager';
import { UnitHealthProvider } from '../../../../unit_stats/unit_health/unit_health_provider';
import type { ProcessingNodeData, ProcessingNode as ProcessingNodeType } from '../types';
import { ProcessingNode } from './processing_node';

/** A unit whose one pipeline has the processor that the stats fixtures report on. */
const UNIT_WITH_PROCESSOR: Unit = {
  unit: {
    sources: [],
    destinations: [],
    pipelines: [
      {
        id: 'main',
        supported_telemetry: ['logs'],
        config: [{ name: 'processors', value: ['uppercase-message'] }],
      },
    ],
  },
  ui_metadata: {},
};

/**
 * A processing node as the Map draws it, with its stats from a fixture scenario. The stats arrive
 * through the real stats manager, so the node goes through the same states as on the Map. It reads
 * the unit from a story context, because there is no canvas to ask.
 */
function ProcessingNodeStory({
  scenario,
  healthScenario = 'up',
  statsDelayMs = 0,
  isAwaitingActivity = false,
  data,
}: {
  scenario: StatsFixtureScenario;
  healthScenario?: HealthFixtureScenario;
  statsDelayMs?: number;
  isAwaitingActivity?: boolean;
  data: ProcessingNodeData;
}) {
  const client = useMemo(
    () => createFixtureUnitStatsClient({ scenario, delayMs: statsDelayMs }),
    [scenario, statsDelayMs]
  );
  const healthClient = useMemo(
    () => createFixtureUnitHealthClient({ scenario: healthScenario }),
    [healthScenario]
  );

  return (
    <ReactFlowProvider>
      <StatsManagerProvider unitId="default" client={client}>
        <UnitHealthProvider unitId="default" client={healthClient}>
          <StoryAwaitingActivityContext.Provider value={isAwaitingActivity}>
            <StoryUnitContext.Provider value={UNIT_WITH_PROCESSOR}>
              <div style={{ position: 'relative', inlineSize: 'fit-content' }}>
                <ProcessingNode
                  {...({
                    id: 'story-processing',
                    data,
                    selected: false,
                    dragging: false,
                  } as NodeProps<ProcessingNodeType>)}
                />
              </div>
            </StoryUnitContext.Provider>
          </StoryAwaitingActivityContext.Provider>
        </UnitHealthProvider>
      </StatsManagerProvider>
    </ReactFlowProvider>
  );
}

const meta: Meta<typeof ProcessingNodeStory> = {
  component: ProcessingNodeStory,
  title: 'streams/canvas/ProcessingNode',
};

export default meta;
type Story = StoryObj<typeof ProcessingNodeStory>;

/** A stats response that does not come back while the story is open. */
const NEVER_ARRIVES_MS = 60 * 60 * 1000;

const PIPELINE_SLOT: ProcessingNodeData = {
  ref: { kind: PROCESSING_SLOT_KIND.pipeline, pipelineId: 'main' },
  title: 'Processing',
  processorCount: 1,
  editable: true,
  output: 'connect',
};

/** Records reach the slot: the rate and the time a record spends in it. */
export const Running: Story = {
  args: { scenario: 'data', data: PIPELINE_SLOT },
};

/** Nothing has reached the slot in the window: `0/s`, with no time. */
export const NoData: Story = {
  args: { scenario: 'noData', data: PIPELINE_SLOT },
};

/** The stats have not arrived yet: pulsing "Loading" text with no dot, shown after a short delay. */
export const Loading: Story = {
  args: { scenario: 'data', statsDelayMs: NEVER_ARRIVES_MS, data: PIPELINE_SLOT },
};

/** Given its first processors by a save, with nothing received yet: pulsing "Waiting" text. */
export const Waiting: Story = {
  args: { scenario: 'noData', isAwaitingActivity: true, data: PIPELINE_SLOT },
};

/** The unit is down: the compact red text, even though the window holds rows. No tooltip. */
export const SomethingWentWrongUnitDown: Story = {
  args: { scenario: 'data', healthScenario: 'down', data: PIPELINE_SLOT },
};

/** The stats of the slot could not be loaded: the same red text, with the reason on hover. */
export const SomethingWentWrongStatsFailed: Story = {
  args: { scenario: 'processorError', data: PIPELINE_SLOT },
};
