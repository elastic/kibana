/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { streamsUnitIdentifierSchema } from '@kbn/streams-schema';
import { lazySchema, z } from '@kbn/zod/v4';
import { STREAMS_V2_API_PRIVILEGES } from '../../../../common/constants';
import {
  unitPreviewSampleRequestSchema,
  unitPreviewSimulateRequestSchema,
  type UnitPreviewSampleResponse,
  type UnitPreviewSimulateResponse,
} from '../../../../common/unit_preview';
import { createServerRoute } from '../../create_server_route';
import { getRequestAbortSignal } from '../../utils/get_request_abort_signal';
import { assertStreamsCanvasEnabled } from './assert_streams_canvas_enabled';

// The request sizes the preview service accepts, both above Kibana's default of 1 MiB.
// `simulate` carries the sampled records back. Kibana measures the body it receives and the
// service the one Kibana sends, where the draft is YAML inside a JSON string. That can be a
// little larger, so a body just under the limit can still get a 413 from the service.
const SAMPLE_MAX_BYTES = 4 * 1024 * 1024;
const SIMULATE_MAX_BYTES = 8 * 1024 * 1024;

const unitPathSchema = () => z.object({ id: streamsUnitIdentifierSchema.describe('The unit id.') });

export const sampleUnitPreviewRoute = createServerRoute({
  endpoint: 'POST /internal/streams/unit/{id}/_sample',
  options: {
    access: 'internal',
    summary: 'Sample the records that reach a node of a Streams unit',
    description:
      'Asks the pipeline preview service for recent records that reach a processing node of the draft unit, and for where the other records went. The draft does not have to be saved.',
    body: {
      maxBytes: SAMPLE_MAX_BYTES,
    },
  },
  security: {
    authz: {
      requiredPrivileges: [STREAMS_V2_API_PRIVILEGES.manage],
    },
  },
  params: lazySchema(() =>
    z.object({
      path: unitPathSchema(),
      body: unitPreviewSampleRequestSchema,
    })
  ),
  handler: async ({
    params,
    request,
    getScopedClients,
    unitPreview,
  }): Promise<UnitPreviewSampleResponse> => {
    const { uiSettingsClient } = await getScopedClients({ request });

    await assertStreamsCanvasEnabled(uiSettingsClient);

    return await unitPreview.sample({
      unitId: params.path.id,
      request: params.body,
      abortSignal: getRequestAbortSignal(request),
    });
  },
});

export const simulateUnitPreviewRoute = createServerRoute({
  endpoint: 'POST /internal/streams/unit/{id}/_simulate',
  options: {
    access: 'internal',
    summary: 'Simulate the steps of a node of a Streams unit',
    description:
      'Asks the pipeline preview service to run the steps of a processing node of the draft unit on sampled records, and returns what each step did and what leaves the node. Nothing is written.',
    body: {
      maxBytes: SIMULATE_MAX_BYTES,
    },
  },
  security: {
    authz: {
      requiredPrivileges: [STREAMS_V2_API_PRIVILEGES.manage],
    },
  },
  params: lazySchema(() =>
    z.object({
      path: unitPathSchema(),
      body: unitPreviewSimulateRequestSchema,
    })
  ),
  handler: async ({
    params,
    request,
    getScopedClients,
    unitPreview,
  }): Promise<UnitPreviewSimulateResponse> => {
    const { uiSettingsClient } = await getScopedClients({ request });

    await assertStreamsCanvasEnabled(uiSettingsClient);

    return await unitPreview.simulate({
      unitId: params.path.id,
      request: params.body,
      abortSignal: getRequestAbortSignal(request),
    });
  },
});

export const unitPreviewRoutes = {
  ...sampleUnitPreviewRoute,
  ...simulateUnitPreviewRoute,
};
