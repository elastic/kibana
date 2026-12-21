/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Meta, StoryObj } from '@storybook/react';
import React, { useMemo } from 'react';
import { ReactFlowProvider, type NodeProps } from '@xyflow/react';
import { createMemoryHistory } from 'history';
import * as t from 'io-ts';
import { createRouter, RouterProvider, type RouteMap } from '@kbn/typed-react-router-config';
import { useKibana } from '../../../../../hooks/use_kibana';
import {
  createFixtureStreamsRepositoryClient,
  createFixtureUnitStatsClient,
} from '../../../../../services/unit_stats_client/fixture_unit_stats_client';
import { StreamsAppContextProvider } from '../../../../streams_app_context_provider';
import type { StatsFixtureScenario } from '../../../../../services/unit_stats_client/fixture_unit_stats_client';
import {
  createFixtureUnitHealthClient,
  type HealthFixtureScenario,
} from '../../../../../services/unit_health_client/fixture_unit_health_client';
import { StatsManagerProvider } from '../../../../unit_stats/state_management/use_stats_manager';
import { UnitHealthProvider } from '../../../../unit_stats/unit_health/unit_health_provider';
import { StoryAwaitingActivityContext } from '../../../../../../.storybook/mock_use_is_awaiting_activity';
import type { DestinationNodeData, DestinationNode as DestinationNodeType } from '../types';
import { PendingConnectionProvider, type PendingConnection } from '../canvas_connection_highlight';
import { withFlowHighlight } from '../canvas_flow_highlight';
import { DestinationNode } from './destination_node';

// The route of the unit, which the popover reads the unit from when it asks for the series of a
// destination. Nothing renders it, and the page of the unit is not loaded.
const storyRouter = createRouter<RouteMap>({
  '/v2/unit/{unitId}/{tab}': {
    element: <></>,
    params: t.type({ path: t.type({ unitId: t.string, tab: t.string }) }),
  },
});
const storyHistory = createMemoryHistory({ initialEntries: ['/v2/unit/default/map'] });

const FlowHighlightedDestinationNode = withFlowHighlight(DestinationNode);

/**
 * The popover of a node asks for the series of its destination with a client that it builds from
 * the repository client of the page. This gives that client the answers of the fixture scenario.
 */
function FixtureRepositoryClient({
  scenario,
  children,
}: React.PropsWithChildren<{ scenario: StatsFixtureScenario }>) {
  const kibana = useKibana();
  const context = useMemo(
    () => ({
      ...kibana,
      dependencies: {
        start: {
          ...kibana.dependencies.start,
          streams: {
            ...kibana.dependencies.start.streams,
            streamsRepositoryClient: createFixtureStreamsRepositoryClient(scenario),
          },
        },
      },
    }),
    [kibana, scenario]
  );

  return <StreamsAppContextProvider context={context}>{children}</StreamsAppContextProvider>;
}

/**
 * A destination node as the Map draws it, with its stats from a fixture scenario. The stats arrive
 * through the real stats manager, so the footer goes through the same states as on the Map. Hover
 * the red badge to open the failure popover.
 */
function DestinationNodeStory({
  scenario,
  healthScenario = 'up',
  statsDelayMs = 0,
  isAwaitingActivity = false,
  data,
  pendingConnection = null,
}: {
  scenario: StatsFixtureScenario;
  healthScenario?: HealthFixtureScenario;
  statsDelayMs?: number;
  isAwaitingActivity?: boolean;
  data: DestinationNodeData;
  pendingConnection?: PendingConnection | null;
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
    <RouterProvider history={storyHistory} router={storyRouter}>
      <FixtureRepositoryClient scenario={scenario}>
        <ReactFlowProvider>
          <StatsManagerProvider unitId="default" client={client}>
            <UnitHealthProvider unitId="default" client={healthClient}>
              <StoryAwaitingActivityContext.Provider value={isAwaitingActivity}>
                <PendingConnectionProvider value={pendingConnection}>
                  <div style={{ inlineSize: 280, paddingBlockStart: 260 }}>
                    <FlowHighlightedDestinationNode
                      {...({
                        id: 'story-destination',
                        data,
                        selected: false,
                        dragging: false,
                      } as NodeProps<DestinationNodeType>)}
                    />
                  </div>
                </PendingConnectionProvider>
              </StoryAwaitingActivityContext.Provider>
            </UnitHealthProvider>
          </StatsManagerProvider>
        </ReactFlowProvider>
      </FixtureRepositoryClient>
    </RouterProvider>
  );
}

const meta: Meta<typeof DestinationNodeStory> = {
  component: DestinationNodeStory,
  title: 'streams/canvas/DestinationNode',
};

export default meta;
type Story = StoryObj<typeof DestinationNodeStory>;

/** A stats response that does not come back while the story is open. */
const NEVER_ARRIVES_MS = 60 * 60 * 1000;

const ELASTICSEARCH: DestinationNodeData = {
  title: 'logs-stuff',
  subtitle: 'Auto',
  destinationId: 'es-prod',
  destinationType: 'elasticsearch',
  iconType: 'database',
  hasSavedSource: true,
  signals: ['logs'],
  indexCount: 3,
};

/** Delivering, with no failures: the rate and the latency, and no warning. */
export const Healthy: Story = {
  args: { scenario: 'data', data: ELASTICSEARCH },
};

/** A name and a subtitle too long for the card: each is cut to one line, with the full text on hover. */
export const LongNameAndSubtitle: Story = {
  args: {
    scenario: 'data',
    data: {
      ...ELASTICSEARCH,
      title: 'application-logs-from-the-acme-shop-storefront-and-checkout-services',
      subtitle:
        'Application logs from the acme-shop storefront and checkout services, retained in Elasticsearch.',
    },
  },
};

/** Every signal, listed out of order: the badges keep their order and stay on one row. */
export const AllSignals: Story = {
  args: {
    scenario: 'data',
    data: { ...ELASTICSEARCH, signals: ['docs', 'traces', 'metrics', 'logs'], indexCount: 12 },
  },
};

/** Every item refused with a 401: the class has a stat and no causes. */
export const ElasticsearchAuthenticationFailures: Story = {
  args: {
    scenario: 'authFailures',
    data: { ...ELASTICSEARCH, title: 'es-dev', destinationId: 'es-dev' },
  },
};

/** An S3 destination counts upload attempts, while its incoming rate stays in events. */
export const S3UploadAttemptFailures: Story = {
  args: {
    scenario: 's3Failures',
    data: {
      title: 'Archive',
      subtitle: 'my-bucket',
      destinationId: 's3-test',
      destinationType: 's3',
      iconType: 'logoAWS',
      hasSavedSource: true,
      signals: ['logs'],
    },
  },
};

/** The failure query failed: real numbers, a partial icon, and no failure rates. */
export const PartialStats: Story = {
  args: {
    scenario: 'partialFailure',
    data: { ...ELASTICSEARCH, title: 'es-dev', destinationId: 'es-dev' },
  },
};

/** Nothing has arrived in the window: `0/s`, with no latency. */
export const NoData: Story = {
  args: { scenario: 'noData', data: ELASTICSEARCH },
};

/** The stats have not arrived yet: "Waiting for data" and a pulse, shown after a short delay. */
export const Loading: Story = {
  args: { scenario: 'data', statsDelayMs: NEVER_ARRIVES_MS, data: ELASTICSEARCH },
};

/** Added by a save, with nothing received yet: "Waiting for data" and a pulse. */
export const Waiting: Story = {
  args: { scenario: 'noData', isAwaitingActivity: true, data: ELASTICSEARCH },
};

/** The unit is down: red text in place of the stats, even though the window holds rows, with the reason on hover. */
export const SomethingWentWrongUnitDown: Story = {
  args: { scenario: 'data', healthScenario: 'down', data: ELASTICSEARCH },
};

/** The stats could not be loaded: the same red text, with the code and reason on hover. */
export const SomethingWentWrongStatsFailed: Story = {
  args: { scenario: 'kindError', data: ELASTICSEARCH },
};

/** No source feeds the destination in the saved unit, so nothing is requested and it shows `0/s`. */
export const NoSavedSource: Story = {
  args: { scenario: 'data', data: { ...ELASTICSEARCH, hasSavedSource: false } },
};

/** A line is dragged from another node and this destination cannot take it, so the card fades. */
export const DimmedWhileConnecting: Story = {
  args: {
    scenario: 'data',
    data: ELASTICSEARCH,
    pendingConnection: { originId: 'story-source', targetIds: new Set() },
  },
};
