/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { attachmentTools, type VersionedAttachment } from '@kbn/agent-builder-common';
import { agentBuilderMocks } from '@kbn/agent-builder-plugin/server/mocks';
import {
  createAttachmentTools,
  type AttachmentToolsOptions,
} from '@kbn/agent-builder-plugin/server/services/tools/builtin/attachments';
import {
  createAttachmentStateManager,
  type AttachmentTypeDefinition,
} from '@kbn/agent-builder-server/attachments';
import type { AttachmentsService } from '@kbn/agent-builder-server/runner';
import {
  matchBehavior,
  matchRunResult,
} from '../../services/watches/hunt/common/match_run_shapes.fixture';
import { buildUnconfirmedSseData } from '../../services/watches/hunt/common/sse_mapper';
import { createHuntCoordinatorResultAttachmentType } from './hunt_coordinator_result';
import {
  createSignificantSecurityEventAttachmentType,
  SIGNIFICANT_SECURITY_EVENT_ATTACHMENT_ID,
} from './significant_security_event';

const SENTINEL = 'sentinel-free-text-4c1d9e';
const REPORT_ID = 'report-1';
const ATTACHMENT_ID = 'att-1';

const sseType = createSignificantSecurityEventAttachmentType();
const coordinatorType = createHuntCoordinatorResultAttachmentType();
const types = [sseType, coordinatorType];
const formatContext = agentBuilderMocks.attachments.createFormatContextMock();

const attachmentsService: AttachmentsService = {
  getTypeDefinition: (type) => types.find(({ id }) => id === type),
  getRegisteredTypeIds: () => types.map(({ id }) => id),
  convertAttachmentTool: () => {
    throw new Error('No attachment-bound tool is used here');
  },
};

const baseMatch = matchBehavior();
const [baseRow] = baseMatch.unlinked_match?.hits ?? [];
const run = matchRunResult('matches only');
const runWithSentinel = {
  ...run,
  tier2: run.tier2 && {
    ...run.tier2,
    behaviors: [
      matchBehavior({
        unlinked_match: {
          ...baseMatch.unlinked_match,
          hits: [{ ...baseRow, fields: { 'process.command_line': SENTINEL } }],
        },
      }),
    ],
  },
};
const [finding] = buildUnconfirmedSseData(runWithSentinel, REPORT_ID, { spaceId: 'default' });

const stored = async (type: AttachmentTypeDefinition, input: unknown): Promise<unknown> => {
  const result = await type.validate(input);
  if (!result.valid) {
    throw new Error(result.error);
  }
  return result.data;
};

const coordinatorEnvelope = {
  run_id: run.run_id,
  report_id: REPORT_ID,
  state: 'completed',
  result: { ...runWithSentinel, unconfirmed_sse: [finding] },
};

interface Subject {
  type: AttachmentTypeDefinition;
  hidden: boolean;
  agentText: string;
  written: object;
  unreadable: object;
}

const SUBJECTS: Array<[string, Subject]> = [
  [
    'a "Needs review" finding',
    {
      type: sseType,
      hidden: false,
      agentText: 'Finding: needs review.',
      written: finding.data,
      unreadable: { ...finding.data, status: 'snoozed' },
    },
  ],
  [
    'the hidden coordinator result that carries the finding',
    {
      type: coordinatorType,
      hidden: true,
      agentText: 'Internal workflow state, not analyst content.',
      written: coordinatorEnvelope,
      unreadable: { ...coordinatorEnvelope, retried: true },
    },
  ],
];

const agentVisibleOutput = async ({
  subject,
  data,
  options,
  toolId,
  params,
}: {
  subject: Subject;
  data: unknown;
  options: AttachmentToolsOptions;
  toolId: string;
  params: Record<string, unknown>;
}): Promise<string> => {
  const attachment: VersionedAttachment = {
    id: ATTACHMENT_ID,
    type: subject.type.id,
    current_version: 1,
    hidden: subject.hidden,
    versions: [{ version: 1, created_at: '2026-07-30T15:00:00.000Z', content_hash: 'h', data }],
  };
  const manager = createAttachmentStateManager([attachment], {
    getTypeDefinition: attachmentsService.getTypeDefinition,
  });
  const tool = createAttachmentTools(options).find(({ id }) => id === toolId);
  if (!tool) {
    throw new Error(`No ${toolId} tool`);
  }
  const output = await tool.handler(params, {
    ...agentBuilderMocks.tools.createHandlerContext(),
    attachments: manager.forToolCall('call-1'),
  });
  return JSON.stringify(output);
};

const AGENT_RUN_OPTIONS: AttachmentToolsOptions = { attachmentsService, formatContext };
const READ = { toolId: attachmentTools.read, params: { attachment_id: ATTACHMENT_ID } };
const DIFF = {
  toolId: attachmentTools.diff,
  params: { attachment_id: ATTACHMENT_ID, from_version: 1, to_version: 1 },
};

describe('free text on a Hunt Watch finding, as the platform attachment tools return it', () => {
  it('is stored on the finding in the match rows, a field the agent text never prints', async () => {
    const data = await stored(sseType, finding.data);
    const agentText = await sseType.format(
      { id: ATTACHMENT_ID, type: SIGNIFICANT_SECURITY_EVENT_ATTACHMENT_ID, data },
      formatContext
    );

    expect(JSON.stringify(data)).toContain(SENTINEL);
    expect(JSON.stringify(await agentText.getRepresentation?.())).not.toContain(SENTINEL);
  });

  describe.each(SUBJECTS)('on %s', (_label, subject) => {
    it('stays out of attachment_read with the agent run wiring, which returns the agent text', async () => {
      const output = await agentVisibleOutput({
        subject,
        data: await stored(subject.type, subject.written),
        options: AGENT_RUN_OPTIONS,
        ...READ,
      });

      expect(output).toContain(subject.agentText);
      expect(output).not.toContain(SENTINEL);
    });

    it('reaches the agent through attachment_read with no format context', async () => {
      const output = await agentVisibleOutput({
        subject,
        data: await stored(subject.type, subject.written),
        options: { attachmentsService },
        ...READ,
      });

      expect(output).toContain(SENTINEL);
    });

    it('reaches the agent through attachment_read when format throws on the stored payload', async () => {
      const data = subject.unreadable;
      const format = () =>
        subject.type.format({ id: ATTACHMENT_ID, type: subject.type.id, data }, formatContext);

      expect(format).toThrow();
      expect(
        await agentVisibleOutput({ subject, data, options: AGENT_RUN_OPTIONS, ...READ })
      ).toContain(SENTINEL);
    });

    it('reaches the agent through attachment_diff with the agent run wiring', async () => {
      const output = await agentVisibleOutput({
        subject,
        data: await stored(subject.type, subject.written),
        options: AGENT_RUN_OPTIONS,
        ...DIFF,
      });

      expect(output).toContain(SENTINEL);
    });
  });
});
