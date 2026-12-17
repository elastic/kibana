/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { agentBuilderMocks } from '@kbn/agent-builder-plugin/server/mocks';
import type { AttachmentStateManager } from '@kbn/agent-builder-server/attachments';
import { STREAMS_UNIT_ATTACHMENT_TYPE } from '../../../common/unit_copilot';
import type { StreamsUnitAttachmentData } from '../../../common/unit_copilot';
import { draftUnit } from '../../lib/unit_copilot/unit_fixtures';
import { unitAttachment } from './test_helpers';
import {
  STREAMS_DESIGN_UNIT_TOOL_ID,
  STREAMS_GET_UNIT_STATS_TOOL_ID,
  STREAMS_GET_UNIT_TOOL_ID,
} from './tool_ids';
import {
  createUnitAttachmentType,
  findConversationUnit,
  findDraftTarget,
} from './unit_attachment_type';

const data: StreamsUnitAttachmentData = {
  unit_id: 'default',
  unit: draftUnit,
  has_unsaved_changes: true,
  can_edit: true,
};

const represent = async (attachmentData: StreamsUnitAttachmentData): Promise<string> => {
  const type = createUnitAttachmentType();
  const formatted = await type.format(
    { id: 'streams-unit-default', type: STREAMS_UNIT_ATTACHMENT_TYPE, data: attachmentData },
    agentBuilderMocks.attachments.createFormatContextMock()
  );
  const representation = await formatted.getRepresentation?.();
  if (representation?.type !== 'text') {
    throw new Error('Expected a text representation');
  }
  return representation.value;
};

describe('Streams Map attachment type', () => {
  it('accepts a unit and refuses anything else', async () => {
    const { validate } = createUnitAttachmentType();

    expect(await validate(data)).toEqual({ valid: true, data });
    expect(await validate({ ...data, unit: { sources: 'none' } })).toMatchObject({ valid: false });
    expect(await validate({ ...data, unit_id: '../etc' })).toMatchObject({ valid: false });
    expect(await validate('unit')).toMatchObject({ valid: false });
  });

  it('shows the agent the unit as YAML and how to change it', async () => {
    const text = await represent(data);

    expect(text).toContain('unit "default"');
    expect(text).toContain('changes the user has not saved yet');
    expect(text).toContain('id: es-checkout');
    expect(text).toContain(STREAMS_DESIGN_UNIT_TOOL_ID);
    expect(text).toContain(STREAMS_GET_UNIT_TOOL_ID);
    expect(text).toContain(`\`${STREAMS_GET_UNIT_STATS_TOOL_ID}\``);
  });

  it('tells the agent not to draft for a user who cannot edit', async () => {
    const text = await represent({ ...data, has_unsaved_changes: false, can_edit: false });

    expect(text).toContain('matches the saved unit');
    expect(text).toContain(`do not call \`${STREAMS_DESIGN_UNIT_TOOL_ID}\``);
  });

  describe('findConversationUnit', () => {
    const manager = (
      active: Array<{ id: string; type: string }>,
      snapshots: Record<string, unknown>
    ) =>
      ({
        getActive: () => active,
        get: (id: string) => snapshots[id],
      }) as unknown as Pick<AttachmentStateManager, 'get' | 'getActive'>;

    it('finds the Map of the unit among other attachments, and nothing for another unit or other content', () => {
      const { active, snapshot } = unitAttachment(data);

      expect(
        findConversationUnit(
          manager([{ id: 'note', type: 'text' }, ...active], { [snapshot.id]: snapshot }),
          'default'
        )
      ).toEqual({ attachmentId: 'streams-unit-default', data });
      expect(
        findConversationUnit(manager(active, { [snapshot.id]: snapshot }), 'other')
      ).toBeUndefined();
      expect(
        findConversationUnit(
          manager(active, { [snapshot.id]: { ...snapshot, data: { version: 1, data: {} } } }),
          'default'
        )
      ).toBeUndefined();
    });

    it('takes the only Map of the conversation as the target of a draft for a unit no Map shows', () => {
      const { active, snapshot } = unitAttachment(data);
      const other = unitAttachment({ ...data, unit_id: 'other' }, 'streams-unit-other');
      const one = manager(active, { [snapshot.id]: snapshot });
      const two = manager([...active, ...other.active], {
        [snapshot.id]: snapshot,
        [other.snapshot.id]: other.snapshot,
      });

      expect(findDraftTarget(one, 'checkout')?.data.unit_id).toBe('default');
      expect(findDraftTarget(two, 'other')?.data.unit_id).toBe('other');
      expect(findDraftTarget(two, 'checkout')).toBeUndefined();
    });
  });
});
