/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type { AiSummaryMetadataDoc, AiSummaryVariantMode } from '@kbn/entity-store/common';
import { AI_SUMMARY_EVENT_ACTION, buildAiSummaryVariantFilter } from '@kbn/entity-store/common';
import { AI_SUMMARY_TEXT_MAX_LENGTH } from '@kbn/cloud-security-posture-common/schema/graph/v1';
import { fetchEntityAiSummary } from './fetch_entity_ai_summary';

const ENTITY_ID = 'user:alice@corp.example';
const GENERATED_AT = 1_780_000_000_000;

const makeDoc = (highlights: Array<{ title: string; text: string }>): AiSummaryMetadataDoc =>
  ({
    '@timestamp': '2026-06-01T00:00:00.000Z',
    'event.kind': 'event',
    'event.action': AI_SUMMARY_EVENT_ACTION,
    'entity.id': ENTITY_ID,
    'entity.type': 'user',
    'Ai_summary.generated_by': 'someone',
    'Ai_summary.generated_at': GENERATED_AT,
    'Ai_summary.highlights': highlights,
    'Ai_summary.staleness': { enabled_signals: [], snapshot: {} },
  }) as AiSummaryMetadataDoc;

const highlight = (text: string) => ({ title: 'title', text });

describe('fetchEntityAiSummary', () => {
  const logger = loggingSystemMock.createLogger();
  const getLatestByEntityId = jest.fn();
  const metadataClient = { getLatestByEntityId };

  const run = (mode: AiSummaryVariantMode = 'single') =>
    fetchEntityAiSummary({ metadataClient, logger, entityId: ENTITY_ID, mode });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('maps a doc to the text of its first highlight only', async () => {
    getLatestByEntityId.mockResolvedValue(
      makeDoc([highlight('first'), highlight('second'), highlight('third')])
    );

    await expect(run()).resolves.toEqual({ text: 'first' });
  });

  it('reads the single-entity summary of the given entity', async () => {
    getLatestByEntityId.mockResolvedValue(null);

    await run();

    expect(getLatestByEntityId).toHaveBeenCalledTimes(1);
    expect(getLatestByEntityId).toHaveBeenCalledWith({
      entityId: ENTITY_ID,
      eventAction: AI_SUMMARY_EVENT_ACTION,
      filter: buildAiSummaryVariantFilter('single'),
    });
  });

  it('reads the resolved-group summary of the given entity when the mode is resolved', async () => {
    getLatestByEntityId.mockResolvedValue(null);

    await run('resolved');

    expect(getLatestByEntityId).toHaveBeenCalledWith({
      entityId: ENTITY_ID,
      eventAction: AI_SUMMARY_EVENT_ACTION,
      filter: buildAiSummaryVariantFilter('resolved'),
    });
    expect(buildAiSummaryVariantFilter('resolved')).not.toEqual(
      buildAiSummaryVariantFilter('single')
    );
  });

  it('returns undefined when there is no doc', async () => {
    getLatestByEntityId.mockResolvedValue(null);

    await expect(run()).resolves.toBeUndefined();
  });

  it('returns undefined when the doc has no highlights', async () => {
    getLatestByEntityId.mockResolvedValue(makeDoc([]));

    await expect(run()).resolves.toBeUndefined();
  });

  it('returns undefined when the first highlight text is blank', async () => {
    getLatestByEntityId.mockResolvedValue(makeDoc([highlight('   '), highlight('second')]));

    await expect(run()).resolves.toBeUndefined();
  });

  it('returns the text unchanged when it is exactly at the schema maximum', async () => {
    const text = 'a'.repeat(AI_SUMMARY_TEXT_MAX_LENGTH);
    getLatestByEntityId.mockResolvedValue(makeDoc([highlight(text)]));

    await expect(run()).resolves.toEqual({ text });
  });

  it('returns undefined, without cutting the text, when it exceeds the schema maximum', async () => {
    getLatestByEntityId.mockResolvedValue(
      makeDoc([highlight('a'.repeat(AI_SUMMARY_TEXT_MAX_LENGTH + 1))])
    );

    await expect(run()).resolves.toBeUndefined();
  });

  it('returns undefined without a warning when the read is forbidden', async () => {
    getLatestByEntityId.mockRejectedValue(
      Object.assign(new Error('security_exception'), { statusCode: 403 })
    );

    await expect(run()).resolves.toBeUndefined();
    expect(logger.warn).not.toHaveBeenCalled();
    expect(logger.debug).toHaveBeenCalled();
  });

  it('returns undefined without a warning when the datastream does not exist', async () => {
    getLatestByEntityId.mockRejectedValue(new Error('index_not_found_exception: no such index'));

    await expect(run()).resolves.toBeUndefined();
    expect(logger.warn).not.toHaveBeenCalled();
    expect(logger.debug).toHaveBeenCalled();
  });

  it('returns undefined and warns on any other error, without logging the entity id', async () => {
    getLatestByEntityId.mockRejectedValue(new Error('boom'));

    await expect(run()).resolves.toBeUndefined();

    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith('Failed to read entity AI summary: boom');
    const allLogged = JSON.stringify([
      ...logger.warn.mock.calls,
      ...logger.debug.mock.calls,
      ...logger.error.mock.calls,
    ]);
    expect(allLogged).not.toContain(ENTITY_ID);
  });
});
