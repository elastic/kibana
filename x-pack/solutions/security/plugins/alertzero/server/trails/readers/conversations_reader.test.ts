/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { TRAIL_INVESTIGATION_BOUNDS, TRAIL_NODE_UNAVAILABLE_REASONS } from '@kbn/alertzero-common';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { conversationRecord, createFakeConversations } from '../__fixtures__/fake_trail_deps';
import { readInvestigations } from './conversations_reader';
import type { InvestigationRecord } from '../build_trail';

const { maxSummaryLength } = TRAIL_INVESTIGATION_BOUNDS;

const readRecord = async (
  overrides: Parameters<typeof conversationRecord>[1]
): Promise<InvestigationRecord | undefined> => {
  const { conversations } = createFakeConversations([conversationRecord('inv-1', overrides)]);
  const records = await readInvestigations(
    conversations,
    ['inv-1'],
    loggingSystemMock.createLogger()
  );
  return records.get('inv-1');
};

describe('readInvestigations', () => {
  it('reads the title, the status and the batch executions as before', async () => {
    expect(
      await readRecord({
        title: 'Alert Triage',
        metadata: { status: 'open', workflow_execution_ids: ['run-1'] },
      })
    ).toMatchObject({
      status: 'ok',
      title: 'Alert Triage',
      investigationStatus: 'open',
      workflowExecutionIds: ['run-1'],
    });
  });

  it('is unavailable for an id that is not found, and for a read that throws', async () => {
    const { conversations, mocks } = createFakeConversations([]);
    const logger = loggingSystemMock.createLogger();

    expect((await readInvestigations(conversations, ['missing'], logger)).get('missing')).toEqual({
      status: 'unavailable',
      reason: TRAIL_NODE_UNAVAILABLE_REASONS.investigationNotFound,
    });

    mocks.bulkGet.mockRejectedValue(new Error('boom'));
    expect((await readInvestigations(conversations, ['x'], logger)).get('x')).toEqual({
      status: 'unavailable',
      reason: TRAIL_NODE_UNAVAILABLE_REASONS.investigationUnreadable,
    });
  });

  describe('summary', () => {
    it('carries the stored summary', async () => {
      expect(await readRecord({ metadata: { summary: 'Routine health check.' } })).toMatchObject({
        summary: 'Routine health check.',
      });
    });

    it('keeps a summary of the cap and cuts one of cap + 1 to the cap, ending with one marker', async () => {
      const atCap = await readRecord({ metadata: { summary: 'a'.repeat(maxSummaryLength) } });
      expect(atCap).toMatchObject({ summary: 'a'.repeat(maxSummaryLength) });

      const overCap = await readRecord({ metadata: { summary: 'a'.repeat(maxSummaryLength + 1) } });
      expect(overCap).toMatchObject({ summary: `${'a'.repeat(maxSummaryLength - 1)}…` });
    });

    it('leaves a hostile summary as text and keeps its line breaks', async () => {
      const summary = '<img src=x onerror=alert(1)>\n[a](javascript:alert(1))‮\u0000';
      expect(await readRecord({ metadata: { summary } })).toMatchObject({ summary });
    });

    it('is absent when missing, empty, blank or not a string', async () => {
      // Stored metadata is read as it is: write the shapes the type does not allow through JSON.
      for (const stored of [
        {},
        { summary: '' },
        { summary: '  \n ' },
        { summary: 5 },
        { summary: null },
        { summary: ['text'] },
        { summary: { text: 'x' } },
      ]) {
        const record = await readRecord({ metadata: JSON.parse(JSON.stringify(stored)) });
        expect(record).toMatchObject({ status: 'ok' });
        expect(record).not.toHaveProperty('summary');
      }
      const noMetadata = await readRecord({ metadata: undefined });
      expect(noMetadata).not.toHaveProperty('summary');
    });
  });

  describe('updatedAt', () => {
    it('is the update time of the conversation, as an ISO string', async () => {
      expect(await readRecord({ updated_at: '2026-11-30T15:29:39.384Z' })).toMatchObject({
        updatedAt: '2026-11-30T15:29:39.384Z',
      });
      expect(await readRecord({ updated_at: '2026-11-30T17:29:39.384+02:00' })).toMatchObject({
        updatedAt: '2026-11-30T15:29:39.384Z',
      });
    });

    it('is absent when the update time cannot be parsed', async () => {
      for (const unparsable of ['yesterday', '', undefined]) {
        const record = await readRecord({ updated_at: unparsable });
        expect(record).toMatchObject({ status: 'ok' });
        expect(record).not.toHaveProperty('updatedAt');
      }
    });
  });
});
