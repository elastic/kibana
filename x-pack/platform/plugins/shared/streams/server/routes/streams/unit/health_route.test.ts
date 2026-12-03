/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { StatusError } from '../../../lib/streams/errors/status_error';
import { getStreamsUnitHealthRoute } from './health_route';

const mockGetUnit = jest.fn();
const mockGetUnitLiveness = jest.fn();

jest.mock('../../../lib/saved_objects/streams_unit_service', () => ({
  StreamsUnitService: jest.fn().mockImplementation(() => ({ getUnit: mockGetUnit })),
}));

const liveness = { state: 'up', last_seen: '2026-11-25T18:37:31.248Z' };

const firstPublishedAt = '2026-11-25T10:00:00.000Z';

const storedUnit = (destinations: Array<{ id: string; type: string }>) => ({
  unit: { sources: [], destinations, pipelines: [] },
  ui_metadata: {},
  metadata: { first_published_at: firstPublishedAt },
});

const route = getStreamsUnitHealthRoute['GET /internal/streams/unit/{id}/_health'];

const callHandler = ({ canvasEnabled = true }: { canvasEnabled?: boolean } = {}) =>
  route.handler({
    params: { path: { id: 'default' } },
    request: {},
    logger: loggingSystemMock.createLogger(),
    telemetry: {
      startTrackingEndpointLatency: () => () => {},
      reportStreamsStateError: jest.fn(),
    },
    getScopedClients: async () => ({
      uiSettingsClient: { get: async () => canvasEnabled },
      unitSoClient: {},
      unitStatsClient: { getUnitLiveness: mockGetUnitLiveness },
    }),
  } as never);

describe('GET /internal/streams/unit/{id}/_health handler', () => {
  beforeEach(() => {
    mockGetUnit.mockReset().mockResolvedValue(storedUnit([{ id: 'es', type: 'elasticsearch' }]));
    mockGetUnitLiveness.mockReset().mockResolvedValue(liveness);
  });

  it('returns the liveness of the unit, given when it was first published and that it can report', async () => {
    const response = await callHandler();

    expect(mockGetUnitLiveness).toHaveBeenCalledWith({
      unitId: 'default',
      firstPublishedAt,
      canReport: true,
    });
    expect(response).toEqual({ liveness });
  });

  it('says the unit cannot report when it has no local Elasticsearch destination', async () => {
    mockGetUnit.mockResolvedValue(storedUnit([{ id: 's3', type: 's3' }]));

    await callHandler();

    expect(mockGetUnitLiveness).toHaveBeenCalledWith(expect.objectContaining({ canReport: false }));
  });

  it('is a 404 when the canvas setting is off', async () => {
    await expect(callHandler({ canvasEnabled: false })).rejects.toMatchObject({
      output: { statusCode: 404 },
    });
    expect(mockGetUnit).not.toHaveBeenCalled();
    expect(mockGetUnitLiveness).not.toHaveBeenCalled();
  });

  it('is a 404 when the unit does not exist', async () => {
    mockGetUnit.mockRejectedValue(new StatusError('Streams unit [default] not found.', 404));

    await expect(callHandler()).rejects.toMatchObject({ output: { statusCode: 404 } });
    expect(mockGetUnitLiveness).not.toHaveBeenCalled();
  });
});
