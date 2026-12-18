/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Decorator, Meta, StoryObj } from '@storybook/react';
import { produce } from 'immer-v9';
import React from 'react';
import type { UnifiedDocViewerStorybookArgs } from '../../../../../.storybook/preview';
import minimalAPMFixture from '../../../../__fixtures__/span_apm_minimal.json';
import minimalOtelFixture from '../../../../__fixtures__/span_otel_minimal.json';
import httpServerApmFixture from '../../../../__fixtures__/transaction_http_server_apm.json';
import httpServerOtelFixture from '../../../../__fixtures__/transaction_http_server_otel.json';
import redisClientOtelFixture from '../../../../__fixtures__/span_otel_redis_client.json';
import { getUnifiedDocViewerServices, setUnifiedDocViewerServices } from '../../../../plugin';
import { Overview, type OverviewProps } from './overview';
import { OverviewWithFetching, type OverviewWithFetchingProps } from './overview_with_fetching';

type Args = UnifiedDocViewerStorybookArgs<OverviewProps>;
const meta = {
  title: 'Trace Overview',
  component: Overview,
} satisfies Meta<typeof Overview>;

export default meta;
type Story = StoryObj<Args>;

/**
 * Simplest possible APM span.
 */
export const MinimalApm: Story = {
  name: 'Minimal APM span',
  args: {
    hit: minimalAPMFixture,
  },
  tags: ['apm', 'span'],
};

/**
 * Simplest possible OpenTelemetry span.
 */
export const MinimalOtel: Story = {
  name: 'Minimal Otel span',
  args: {
    hit: minimalOtelFixture,
  },
  tags: ['otel', 'span'],
};

/**
 * Redis client database span, processed by the elasticapmprocessor to add APM attributes.
 */
export const RedisClientOtel: Story = {
  name: 'Redis client span (processed Otel)',
  args: {
    hit: redisClientOtelFixture,
  },
  tags: ['otel', 'db', 'redis', 'client', 'span'],
};

/**
 * APM HTTP transaction
 */
export const ApmHttpServer: Story = {
  name: 'APM HTTP server transaction',
  args: {
    hit: httpServerApmFixture,
  },
  tags: ['transaction', 'span', 'http', 'server', 'apm'],
};

/**
 * OpenTelemetry HTTP server span.
 * Processed by the elasticapmprocessor to add APM transaction and span attributes.
 */
export const OtelHttpServer: Story = {
  name: 'OpenTelemetry HTTP server transaction',
  args: {
    hit: httpServerOtelFixture,
  },
  tags: ['otel', 'transaction', 'span', 'http', 'server', 'apm'],
};

/**
 * Stands in for the APM span lookup and the ad hoc data view that `OverviewWithFetching` builds from
 * the index the span came back from. Without them the component renders its "no trace data" state.
 */
const withFetchedSpan: Decorator = (Story, { args: storyArgs }) => {
  setUnifiedDocViewerServices(
    produce(getUnifiedDocViewerServices(), (draft) => {
      draft.discoverShared.features.registry.getById = jest.fn().mockReturnValue({
        fetchSpan: jest
          .fn()
          .mockResolvedValue({ _id: 'span', _index: 'traces-*', ...minimalOtelFixture.fields }),
      });
      draft.data.dataViews.create = jest.fn().mockResolvedValue(storyArgs.dataView);
    })
  );
  return <Story />;
};

/**
 * The same overview, for callers that only know the span's ids, such as a metric exemplar.
 * It fetches the span document and its data view itself instead of receiving them.
 */
export const WithFetching: StoryObj<UnifiedDocViewerStorybookArgs<OverviewWithFetchingProps>> = {
  name: 'Fetched from a span id',
  render: (storyArgs) => <OverviewWithFetching {...storyArgs} />,
  args: {
    traceId: minimalOtelFixture.fields['trace.id'],
    spanId: minimalOtelFixture.fields['span.id'],
    profileId: 'storybook',
    // Unused by this component, which fetches its own document, but the shared decorator builds it.
    hit: minimalOtelFixture,
  },
  decorators: [withFetchedSpan],
  tags: ['otel', 'span'],
};
