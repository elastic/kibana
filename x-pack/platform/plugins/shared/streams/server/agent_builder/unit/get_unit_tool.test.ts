/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import YAML from 'yaml';
import { ToolResultType } from '@kbn/agent-builder-common/tools/tool_result';
import { StatusError } from '../../lib/streams/errors/status_error';
import { createMockToolContext, invokeHandler } from '../utils/test_helpers';
import { createGetUnitTool } from './get_unit_tool';
import { createUnitToolDeps, draftUnit } from './test_helpers';

const mockGetUnit = jest.fn();

jest.mock('../../lib/saved_objects/streams_unit_service', () => ({
  StreamsUnitService: jest.fn().mockImplementation(() => ({ getUnit: mockGetUnit })),
}));

const setup = (access: { canvasEnabled?: boolean; hasPrivilege?: boolean } = {}) => {
  const { deps, checkPrivileges, unitStatsClient } = createUnitToolDeps(access);
  const run = async (input: { unit_id?: string } = {}) => {
    const output = await invokeHandler(createGetUnitTool(deps), input, createMockToolContext());
    if (!('results' in output)) {
      throw new Error('Expected tool results');
    }
    const [result] = output.results;
    return { type: result.type, data: result.data as Record<string, unknown> };
  };
  return { run, checkPrivileges, unitStatsClient };
};

describe('get unit tool', () => {
  beforeEach(() => {
    mockGetUnit.mockReset().mockResolvedValue({
      unit: draftUnit,
      ui_metadata: {},
      metadata: { first_published_at: '2026-12-01T00:00:00.000Z' },
    });
  });

  it('returns the saved unit and its liveness', async () => {
    const { run, unitStatsClient, checkPrivileges } = setup();
    unitStatsClient.getUnitLiveness.mockResolvedValue({ status: 'up' });

    const { type, data } = await run();

    expect(type).toBe(ToolResultType.other);
    expect(data).toMatchObject({ unit_id: 'default', exists: true, liveness: { status: 'up' } });
    expect(YAML.parse(data.unit_yaml as string)).toMatchObject({
      destinations: [{ id: 'es-checkout' }],
    });
    expect(unitStatsClient.getUnitLiveness).toHaveBeenCalledWith({
      unitId: 'default',
      firstPublishedAt: '2026-12-01T00:00:00.000Z',
    });
    expect(checkPrivileges).toHaveBeenCalledWith('default', { kibana: ['api:read_streams_v2'] });
  });

  it('says so when nothing was saved yet', async () => {
    mockGetUnit.mockRejectedValue(new StatusError('Streams unit [default] not found.', 404));
    const { run, unitStatsClient } = setup();

    const { type, data } = await run();

    expect(type).toBe(ToolResultType.other);
    expect(data).toMatchObject({ unit_id: 'default', exists: false });
    expect(unitStatsClient.getUnitLiveness).not.toHaveBeenCalled();
  });

  it('still returns the unit when its liveness cannot be read', async () => {
    const { run, unitStatsClient } = setup();
    unitStatsClient.getUnitLiveness.mockRejectedValue(new Error('no stats'));

    const { data } = await run();

    expect(data).toMatchObject({ exists: true, liveness_note: 'Liveness could not be read.' });
    expect(data).not.toHaveProperty('liveness');
  });

  it('reads nothing for a user who cannot view the Map', async () => {
    const { run } = setup({ hasPrivilege: false });

    const { type, data } = await run();

    expect(type).toBe(ToolResultType.error);
    expect(data.message).toContain('does not have the privilege to view');
    expect(mockGetUnit).not.toHaveBeenCalled();
  });
});
