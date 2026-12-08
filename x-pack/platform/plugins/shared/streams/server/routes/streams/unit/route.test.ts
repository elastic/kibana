/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import { getStreamsUnitRoute } from './route';

const mockGetUnit = jest.fn();

jest.mock('../../../lib/saved_objects/streams_unit_service', () => ({
  StreamsUnitService: jest.fn(() => ({ getUnit: mockGetUnit })),
}));

const storedUnit = {
  unit: { sources: [], destinations: [], pipelines: [] },
  ui_metadata: { nodes: {} },
  metadata: { updated_at: '2026-12-07T00:00:00.000Z' },
};

const getUnit = ({ isConfigured }: { isConfigured: boolean }) =>
  getStreamsUnitRoute['GET /internal/streams/unit/{id}'].handler({
    params: { path: { id: 'default' } },
    request: {},
    logger: loggerMock.create(),
    telemetry: {
      startTrackingEndpointLatency: jest.fn().mockReturnValue(jest.fn()),
      reportStreamsStateError: jest.fn(),
    },
    getScopedClients: jest.fn().mockResolvedValue({
      unitSoClient: {},
      uiSettingsClient: { get: jest.fn().mockResolvedValue(true) },
    }),
    unitPreview: { isConfigured, sample: jest.fn(), simulate: jest.fn() },
  } as never);

describe('GET /internal/streams/unit/{id}', () => {
  beforeEach(() => {
    mockGetUnit.mockReset().mockResolvedValue(storedUnit);
  });

  it.each([true, false])(
    'returns the stored unit and whether the preview is configured (%s)',
    async (isConfigured) => {
      await expect(getUnit({ isConfigured })).resolves.toEqual({
        unit: storedUnit.unit,
        ui_metadata: storedUnit.ui_metadata,
        preview_configured: isConfigured,
      });
      expect(mockGetUnit).toHaveBeenCalledWith('default');
    }
  );
});
