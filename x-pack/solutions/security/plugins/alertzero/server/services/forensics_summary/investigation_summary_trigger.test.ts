/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse } from 'yaml';
import { evaluateKql } from '@kbn/eval-kql';
import {
  ALERTZERO_INVESTIGATION_SUMMARY_WORKFLOW_ID,
  getManagedWorkflowDefinition,
} from '@kbn/workflows/managed';
import { getForensicsAttachmentIds, getForensicsSummaryCardId } from './constants';

const KI_ID = '8f14e45f-ceea-467a-9575-1ec2bd6d4a1b';

const { triggers } = parse(
  getManagedWorkflowDefinition(ALERTZERO_INVESTIGATION_SUMMARY_WORKFLOW_ID)?.yaml ?? ''
) as {
  triggers: Array<{ type: string; on: { condition: string } }>;
};
const { condition } = triggers[0].on;

/** An `ai.conversation.updated` payload, shaped as the Agent Builder describes a conversation write. */
const write = (overrides: Record<string, unknown>) => ({
  conversationId: 'investigation-1',
  templateId: 'investigation',
  source: 'api',
  changeKinds: ['events', 'attachments'],
  eventTypes: [],
  actorTypes: ['user'],
  attachmentTypes: [],
  attachmentIds: [],
  changedFields: [],
  ...overrides,
});

/** Whether the workflow runs for a write, evaluated the way the workflow engine evaluates trigger conditions. */
const runsFor = (payload: Record<string, unknown>): boolean =>
  evaluateKql(condition, { event: payload });

const cardPost = (generation: number) =>
  write({
    eventTypes: ['attachment_added'],
    attachmentTypes: ['visualization'],
    attachmentIds: [getForensicsSummaryCardId(KI_ID, generation)],
  });

describe('AlertZero investigation summary trigger', () => {
  it('skips the forensics summary card being posted, first or reposted', () => {
    expect(runsFor(cardPost(1))).toBe(false);
    expect(runsFor(cardPost(2))).toBe(false);
    expect(runsFor(cardPost(12))).toBe(false);
  });

  it('runs on the Endpoint Analysis findings being attached', () => {
    const { timeline, iocs } = getForensicsAttachmentIds(KI_ID);
    expect(
      runsFor(
        write({
          eventTypes: ['attachment_added'],
          attachmentTypes: ['security.timeline'],
          attachmentIds: [timeline],
        })
      )
    ).toBe(true);
    expect(
      runsFor(
        write({
          eventTypes: ['attachment_added'],
          attachmentTypes: ['security.iocs'],
          attachmentIds: [iocs],
        })
      )
    ).toBe(true);
  });

  it('runs on a proposal being attached', () => {
    expect(
      runsFor(
        write({
          eventTypes: ['attachment_added'],
          attachmentTypes: ['proposal'],
          attachmentIds: ['proposal-1'],
        })
      )
    ).toBe(true);
  });

  it('runs on journal notes and comments, which change no attachment', () => {
    expect(runsFor(write({ changeKinds: ['events'], eventTypes: ['text_note'] }))).toBe(true);
    expect(runsFor(write({ changeKinds: ['events'], eventTypes: ['user_message'] }))).toBe(true);
    expect(
      runsFor(
        write({ templateId: 'escalation', changeKinds: ['events'], eventTypes: ['user_message'] })
      )
    ).toBe(true);
  });

  it('skips writes that add nothing to the story', () => {
    expect(runsFor(write({ changeKinds: ['events'], eventTypes: ['execution_terminated'] }))).toBe(
      false
    );
    expect(
      runsFor(
        write({
          changeKinds: ['attachments'],
          attachmentTypes: ['visualization'],
          attachmentIds: [getForensicsSummaryCardId(KI_ID, 1)],
        })
      )
    ).toBe(false);
    expect(
      runsFor(write({ templateId: 'hunt', changeKinds: ['events'], eventTypes: ['text_note'] }))
    ).toBe(false);
  });
});
