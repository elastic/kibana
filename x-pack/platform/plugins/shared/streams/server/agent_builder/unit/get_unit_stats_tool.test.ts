/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolResultType } from '@kbn/agent-builder-common/tools/tool_result';
import type { ToolHandlerContext } from '@kbn/agent-builder-server/tools/handler';
import { StatusError } from '../../lib/streams/errors/status_error';
import {
  destinationStats,
  healthyStats,
  statsUnit,
} from '../../lib/unit_copilot/unit_stats_fixtures';
import { createMockToolContext, invokeHandler } from '../utils/test_helpers';
import { createGetUnitStatsTool } from './get_unit_stats_tool';
import { createUnitToolDeps, unitAttachment } from './test_helpers';

const mockGetUnit = jest.fn();

jest.mock('../../lib/saved_objects/streams_unit_service', () => ({
  StreamsUnitService: jest.fn().mockImplementation(() => ({ getUnit: mockGetUnit })),
}));

const NOW = new Date('2026-12-15T10:15:00.000Z');

interface StatsToolInput {
  unit_id?: string;
  window?: 'last_15_minutes' | 'last_hour' | 'last_24_hours';
  components?: Array<{ kind: 'source' | 'processor' | 'destination'; id: string }>;
}

const setup = ({
  hasUnsavedChanges,
  ...access
}: { canvasEnabled?: boolean; hasPrivilege?: boolean; hasUnsavedChanges?: boolean } = {}) => {
  const { deps, checkPrivileges, unitStatsClient, searchAsUser } = createUnitToolDeps(access);
  unitStatsClient.getStats.mockResolvedValue(healthyStats());
  unitStatsClient.getUnitLiveness.mockResolvedValue({ state: 'up', last_seen: NOW.toISOString() });
  unitStatsClient.getDestinationCollections.mockResolvedValue({
    'es-cash': [{ name: 'logs-cash.otel-default', documents: 11000 }],
    'es-audit': [],
  });

  const context = createMockToolContext();
  const attachments = context.attachments as jest.Mocked<ToolHandlerContext['attachments']>;
  attachments.getActive.mockReturnValue([]);
  if (hasUnsavedChanges !== undefined) {
    const { active, snapshot } = unitAttachment({
      unit_id: 'default',
      unit: statsUnit,
      has_unsaved_changes: hasUnsavedChanges,
      can_edit: true,
    });
    attachments.getActive.mockReturnValue(active as never);
    attachments.get.mockReturnValue(snapshot as never);
  }

  const run = async (input: StatsToolInput = {}) => {
    const output = await invokeHandler(createGetUnitStatsTool(deps), input, context);
    if (!('results' in output)) {
      throw new Error('Expected tool results');
    }
    const [result] = output.results;
    return { type: result.type, data: result.data as Record<string, unknown> };
  };
  return { run, checkPrivileges, unitStatsClient, searchAsUser };
};

describe('get unit stats tool', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW);
    mockGetUnit.mockReset().mockResolvedValue({
      unit: statsUnit,
      ui_metadata: {},
      metadata: { first_published_at: '2026-12-01T00:00:00.000Z' },
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('reads every component of the saved unit over the last 15 minutes by default', async () => {
    const { run, unitStatsClient, checkPrivileges } = setup();

    const { type, data } = await run();

    const window = { start: '2026-12-15T10:00:00.000Z', end: '2026-12-15T10:15:00.000Z' };
    expect(unitStatsClient.getStats).toHaveBeenCalledWith({
      unitId: 'default',
      unit: statsUnit,
      request: { filter: { time_range: window } },
      now: NOW,
    });
    expect(unitStatsClient.getDestinationCollections).toHaveBeenCalledWith({
      unitId: 'default',
      destinationIds: ['es-cash', 'es-audit'],
      window,
    });
    expect(unitStatsClient.getUnitLiveness).toHaveBeenCalledWith({
      unitId: 'default',
      firstPublishedAt: '2026-12-01T00:00:00.000Z',
    });
    expect(checkPrivileges).toHaveBeenCalledWith('default', { kibana: ['api:read_streams_v2'] });

    expect(type).toBe(ToolResultType.other);
    expect(data).toMatchObject({
      unit_id: 'default',
      exists: true,
      window: { name: 'last_15_minutes', ...window },
      liveness: { state: 'up' },
      findings: [],
      no_failure_numbers: [{ kind: 'processor', id: 'drop-debug' }],
      sources: [{ id: 'cash-in', accepted: '12.5 item/s' }],
      processors: [{ id: 'drop-debug' }],
      destinations: [
        { id: 'es-cash', written_to: [{ name: 'logs-cash.otel-default', documents: 11000 }] },
        { id: 'es-audit', written_to: [] },
      ],
    });
    expect(data.note).not.toContain('unsaved');
    expect(data).not.toHaveProperty('not_in_saved_unit');
  });

  it('reads only the components asked for, once each, and says which the saved unit lacks', async () => {
    const { run, unitStatsClient } = setup();
    unitStatsClient.getStats.mockResolvedValue(
      healthyStats({ sources: {}, processors: {}, destinations: { 'es-cash': destinationStats() } })
    );

    const { data } = await run({
      components: [
        { kind: 'destination', id: 'es-cash' },
        { kind: 'destination', id: 'es-cash' },
        { kind: 'source', id: 'only-in-draft' },
      ],
    });

    expect(unitStatsClient.getStats).toHaveBeenCalledWith(
      expect.objectContaining({
        request: expect.objectContaining({
          components: [
            { kind: 'destination', id: 'es-cash' },
            { kind: 'source', id: 'only-in-draft' },
          ],
        }),
      })
    );
    expect(unitStatsClient.getDestinationCollections).toHaveBeenCalledWith(
      expect.objectContaining({ destinationIds: ['es-cash'] })
    );
    expect(data).toMatchObject({
      sources: [],
      destinations: [{ id: 'es-cash' }],
      not_in_saved_unit: [{ kind: 'source', id: 'only-in-draft' }],
    });
  });

  it('says when the Map has unsaved changes that are not running', async () => {
    const unsaved = await setup({ hasUnsavedChanges: true }).run();
    const saved = await setup({ hasUnsavedChanges: false }).run();

    expect(unsaved.data.note).toContain('unsaved changes, which are not running');
    expect(saved.data.note).not.toContain('unsaved');
  });

  it('answers without the liveness and the collections when they cannot be read', async () => {
    const { run, unitStatsClient } = setup();
    unitStatsClient.getUnitLiveness.mockRejectedValue(new Error('heartbeat unavailable'));
    unitStatsClient.getDestinationCollections.mockRejectedValue(new Error('search failed'));

    const { type, data } = await run();

    expect(type).toBe(ToolResultType.other);
    expect(data).toMatchObject({
      liveness_note: 'Liveness could not be read.',
      sources: [{ id: 'cash-in' }],
    });
    expect(data).not.toHaveProperty('liveness');
    expect((data.destinations as Array<Record<string, unknown>>)[0]).not.toHaveProperty(
      'written_to'
    );
  });

  it('reads why a data stream kept the failed documents of a destination in its failure store', async () => {
    const { run, unitStatsClient, searchAsUser } = setup();
    unitStatsClient.getStats.mockResolvedValue(
      healthyStats({ destinations: { 'es-cash': destinationStats({ failed: 0.5 }) } })
    );
    unitStatsClient.getDestinationFailureCauses.mockResolvedValue({
      'es-cash': [
        {
          collection: 'logs-cash.otel-default',
          reason: null,
          status_code: null,
          outcome: 'failure_store',
          kept_in_failure_store: true,
          rate: { value: 0.5, unit: '{item}', time_unit: 's' },
        },
      ],
    });
    searchAsUser.mockResolvedValue({
      aggregations: {
        types: {
          buckets: [
            {
              key: 'document_parsing_exception',
              doc_count: 450,
              newest: {
                hits: {
                  hits: [{ _source: { error: { message: 'failed to parse field [amount]' } } }],
                },
              },
            },
          ],
        },
      },
    });

    const { data } = await run();

    expect(searchAsUser).toHaveBeenCalledWith(
      expect.objectContaining({ index: 'logs-cash.otel-default::failures' })
    );
    expect((data.findings as Array<{ message: string }>)[0].message).toContain(
      'document_parsing_exception (for example: failed to parse field [amount])'
    );
  });

  it('does not read a failure store of this cluster for a destination that writes to another', async () => {
    const { run, unitStatsClient, searchAsUser } = setup();
    const [cashLogs, audit] = statsUnit.destinations;
    mockGetUnit.mockResolvedValue({
      unit: { ...statsUnit, destinations: [{ ...cashLogs, type: 'remote_elasticsearch' }, audit] },
      ui_metadata: {},
    });
    unitStatsClient.getStats.mockResolvedValue(
      healthyStats({ destinations: { 'es-cash': destinationStats({ failed: 0.5 }) } })
    );
    unitStatsClient.getDestinationFailureCauses.mockResolvedValue({
      'es-cash': [
        {
          collection: 'logs-cash.otel-default',
          reason: null,
          status_code: null,
          outcome: 'failure_store',
          kept_in_failure_store: true,
          rate: { value: 0.5, unit: '{item}', time_unit: 's' },
        },
      ],
    });

    const { data } = await run();

    expect(searchAsUser).not.toHaveBeenCalled();
    expect((data.findings as Array<{ message: string }>)[0].message).toContain(
      'and why was not read'
    );
  });

  it('answers without the causes of the failures when they cannot be read', async () => {
    const { run, unitStatsClient, searchAsUser } = setup();
    unitStatsClient.getStats.mockResolvedValue(
      healthyStats({ destinations: { 'es-cash': destinationStats({ failed: 0.5 }) } })
    );
    unitStatsClient.getDestinationFailureCauses.mockRejectedValue(new Error('search failed'));

    const { data } = await run();

    expect(searchAsUser).not.toHaveBeenCalled();
    expect((data.findings as Array<{ code: string }>)[0].code).toBe('destination_failing');
    expect((data.destinations as Array<Record<string, unknown>>)[0]).not.toHaveProperty(
      'top_failure_causes'
    );
  });

  it('says that nothing runs when nothing was saved for the unit', async () => {
    const { run, unitStatsClient } = setup();
    mockGetUnit.mockRejectedValue(new StatusError('Unit not found', 404));

    const { type, data } = await run({ unit_id: 'other' });

    expect(type).toBe(ToolResultType.other);
    expect(data).toMatchObject({ unit_id: 'other', exists: false });
    expect(unitStatsClient.getStats).not.toHaveBeenCalled();
  });

  it('refuses a caller who may not read the Streams Map', async () => {
    const { run, unitStatsClient } = setup({ hasPrivilege: false });

    const { type } = await run();

    expect(type).toBe(ToolResultType.error);
    expect(mockGetUnit).not.toHaveBeenCalled();
    expect(unitStatsClient.getStats).not.toHaveBeenCalled();
  });
});
