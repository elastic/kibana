/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { nodeBuilder } from '@kbn/es-query';
import { loggerMock } from '@kbn/logging-mocks';
import { eventLogClientMock } from '@kbn/event-log-plugin/server/event_log_client.mock';
import { buildGapsFilter } from './build_gaps_filter';
import { getUncoveredGapRange } from './get_uncovered_gap_range';

const ruleId = 'rule-1';
const spaceId = 'space-1';
const range = { gte: '2024-01-01T00:00:00.000Z', lte: '2024-01-01T00:10:00.000Z' };

const mockNewestGaps = (
  eventLogClient: ReturnType<typeof eventLogClientMock.create>,
  ranges: Array<{ gte: string; lte: string }>
) =>
  eventLogClient.findEventsWithAuthFilter.mockResolvedValue({
    total: ranges.length,
    data: ranges.map((gapRange, index) => ({
      _id: `gap-${index}`,
      _index: 'event-log',
      _seq_no: 1,
      _primary_term: 1,
      '@timestamp': '2024-01-01T00:10:00.000Z',
      rule: { id: ruleId },
      kibana: { alert: { rule: { gap: { range: gapRange } } } },
    })),
    page: 1,
    per_page: 1,
  });

describe('getUncoveredGapRange', () => {
  const logger = loggerMock.create();
  let eventLogClient: ReturnType<typeof eventLogClientMock.create>;

  beforeEach(() => {
    jest.resetAllMocks();
    eventLogClient = eventLogClientMock.create();
  });

  it('searches the newest overlapping gap of the rule in its space', async () => {
    mockNewestGaps(eventLogClient, []);

    await getUncoveredGapRange({ eventLogClient, logger, ruleId, spaceId, range });

    expect(eventLogClient.findEventsWithAuthFilter).toHaveBeenCalledWith(
      'alert',
      [ruleId],
      nodeBuilder.is('rule.id', ruleId),
      spaceId,
      {
        filter: buildGapsFilter({ start: range.gte, end: range.lte }),
        sort: [{ sort_field: '@timestamp', sort_order: 'desc' }],
        per_page: 1,
      }
    );
  });

  it('returns the full range when no gap is found', async () => {
    mockNewestGaps(eventLogClient, []);

    expect(await getUncoveredGapRange({ eventLogClient, logger, ruleId, spaceId, range })).toEqual(
      range
    );
  });

  it('returns the range after the end of the newest gap that covers the start', async () => {
    mockNewestGaps(eventLogClient, [
      { gte: '2024-01-01T00:00:00.000Z', lte: '2024-01-01T00:07:00.000Z' },
    ]);

    expect(await getUncoveredGapRange({ eventLogClient, logger, ruleId, spaceId, range })).toEqual({
      gte: '2024-01-01T00:07:00.000Z',
      lte: range.lte,
    });
  });

  it('returns null when the newest gap ends after the new end', async () => {
    mockNewestGaps(eventLogClient, [
      { gte: '2024-01-01T00:00:00.000Z', lte: '2024-01-01T00:11:00.000Z' },
    ]);

    expect(
      await getUncoveredGapRange({ eventLogClient, logger, ruleId, spaceId, range })
    ).toBeNull();
  });

  it('returns the full range and logs a warning when the search fails', async () => {
    eventLogClient.findEventsWithAuthFilter.mockRejectedValue(new Error('search failed'));

    expect(await getUncoveredGapRange({ eventLogClient, logger, ruleId, spaceId, range })).toEqual(
      range
    );
    expect(logger.warn).toHaveBeenCalledWith(
      'Failed to find existing gaps for rule rule-1, reporting the full gap: search failed'
    );
  });
});
