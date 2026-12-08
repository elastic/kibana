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
import { StatsManagerProvider } from '../../../../unit_stats/state_management/use_stats_manager';
import type { SourceNodeData, SourceNode as SourceNodeType } from '../types';
import { PendingConnectionProvider } from '../canvas_connection_highlight';
import { SourceNode } from './source_node';

/**
 * A source node as the Map draws it, with its stats from a fixture scenario. The stats arrive
 * through the real stats manager, so the footer goes through the same states as on the Map.
 */
function SourceNodeStory({
  scenario,
  data,
}: {
  scenario: StatsFixtureScenario;
  data: SourceNodeData;
}) {
  const client = useMemo(() => createFixtureUnitStatsClient({ scenario }), [scenario]);

  return (
    <ReactFlowProvider>
      <StatsManagerProvider unitId="default" client={client}>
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

const OTLP: SourceNodeData = {
  title: 'otlp-input',
  subtitle: 'OTLP',
  sourceId: 'otlp-input',
  sourceType: 'otlp',
  iconType: 'logoObservability',
  signals: ['logs'],
};

/** Receiving data: `Live` and the rate. */
export const Live: Story = {
  args: { scenario: 'data', data: OTLP },
};

/** Nothing has arrived in the window. */
export const WaitingForData: Story = {
  args: { scenario: 'noData', data: OTLP },
};

/** Every request is refused with a 401: the failure badge, and no `Waiting for data...`. */
export const Rejecting: Story = {
  args: { scenario: 'sourceFailures', data: OTLP },
};

/** Accepts most requests and some fail: `Live`, the rate and the failure badge. */
export const LiveWithFailures: Story = {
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
