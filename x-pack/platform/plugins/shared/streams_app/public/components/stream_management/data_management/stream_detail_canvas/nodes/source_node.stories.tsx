/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Meta, StoryObj } from '@storybook/react';
import React, { useMemo } from 'react';
import { ReactFlowProvider, type NodeProps } from '@xyflow/react';
import {
  createFixtureUnitStatsClient,
  type StatsFixtureScenario,
} from '../../../../../services/unit_stats_client/fixture_unit_stats_client';
import {
  createFixtureUnitHealthClient,
  type HealthFixtureScenario,
} from '../../../../../services/unit_health_client/fixture_unit_health_client';
import { StatsManagerProvider } from '../../../../unit_stats/state_management/use_stats_manager';
import { UnitHealthProvider } from '../../../../unit_stats/unit_health/unit_health_provider';
import { StoryAwaitingActivityContext } from '../../../../../../.storybook/mock_use_is_awaiting_activity';
import type { SourceNodeData, SourceNode as SourceNodeType } from '../types';
import { PendingConnectionProvider } from '../canvas_connection_highlight';
import { SourceNode } from './source_node';

/**
 * A source node as the Map draws it, with its stats from a fixture scenario. The stats arrive
 * through the real stats manager, so the footer goes through the same states as on the Map.
 */
function SourceNodeStory({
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
  data: SourceNodeData;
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
            <PendingConnectionProvider value={null}>
              <div style={{ position: 'relative', inlineSize: 'fit-content' }}>
                <SourceNode
                  {...({
                    id: 'story-source',
                    data,
                    selected: false,
                    dragging: false,
                  } as NodeProps<SourceNodeType>)}
                />
              </div>
            </PendingConnectionProvider>
          </StoryAwaitingActivityContext.Provider>
        </UnitHealthProvider>
      </StatsManagerProvider>
    </ReactFlowProvider>
  );
}

const meta: Meta<typeof SourceNodeStory> = {
  component: SourceNodeStory,
  title: 'streams/canvas/SourceNode',
};

export default meta;
type Story = StoryObj<typeof SourceNodeStory>;

/** A stats response that does not come back while the story is open. */
const NEVER_ARRIVES_MS = 60 * 60 * 1000;

const OTLP: SourceNodeData = {
  title: 'otlp-input',
  subtitle: 'OTLP',
  sourceId: 'otlp-input',
  sourceType: 'otlp',
  iconType: 'logoObservability',
  signals: ['logs'],
};

/** Receiving data: the accepted rate. */
export const Running: Story = {
  args: { scenario: 'data', data: OTLP },
};

/** Nothing has arrived in the window: `0/s`. */
export const NoData: Story = {
  args: { scenario: 'noData', data: OTLP },
};

/** The stats have not arrived yet: "Waiting for data" and a pulse, shown after a short delay. */
export const Loading: Story = {
  args: { scenario: 'data', statsDelayMs: NEVER_ARRIVES_MS, data: OTLP },
};

/** Added by a save, with nothing received yet: "Waiting for data" and a pulse. */
export const Waiting: Story = {
  args: { scenario: 'noData', isAwaitingActivity: true, data: OTLP },
};

/** The unit is down and the source has data: the rate, and a warning icon with the reason on hover. */
export const RunningUnitDown: Story = {
  args: { scenario: 'data', healthScenario: 'down', data: OTLP },
};

/** The unit is down and nothing has arrived: `0/s`, with no warning icon. */
export const NoDataUnitDown: Story = {
  args: { scenario: 'noData', healthScenario: 'down', data: OTLP },
};

/** The stats query failed: red text, with the code and reason on hover. */
export const SomethingWentWrong: Story = {
  args: { scenario: 'kindError', data: OTLP },
};

/** Nothing is accepted, and every request fails authentication: `0/s` and the auth failures badge. */
export const Rejecting: Story = {
  args: { scenario: 'sourceFailures', data: OTLP },
};

/** Accepting items, with some requests failing authentication: the rate and the badge. */
export const RunningWithFailures: Story = {
  args: {
    scenario: 'sourceFailures',
    data: {
      title: 'prw-input',
      subtitle: 'Prometheus Remote Write',
      sourceId: 'prw-input',
      sourceType: 'prometheus_remote_write',
      iconType: 'logoPrometheus',
      signals: ['metrics'],
    },
  },
};

/** A name too long for the card: it is cut to one line, with the full name on hover. */
export const LongName: Story = {
  args: {
    scenario: 'data',
    data: {
      ...OTLP,
      title: 'application-logs-from-the-acme-shop-storefront-and-checkout-services',
    },
  },
};

/** Every signal an OTLP source accepts, listed out of order: the badges keep their order and stay on one row. */
export const AllSignals: Story = {
  args: {
    scenario: 'data',
    data: { ...OTLP, signals: ['traces', 'metrics', 'logs'] },
  },
};

/** A direct source reports no stats, so its card has no footer. */
export const WithoutStats: Story = {
  args: {
    scenario: 'data',
    data: {
      title: 'bulk-input',
      subtitle: 'Bulk',
      sourceId: 'bulk-input',
      sourceType: 'bulk',
      iconType: 'logoElasticsearch',
      signals: ['docs'],
    },
  },
};
