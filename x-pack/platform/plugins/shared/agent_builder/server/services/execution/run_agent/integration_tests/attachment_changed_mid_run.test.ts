/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import { ToolResultType, isToolCallStep } from '@kbn/agent-builder-common';
import {
  createScenario,
  dynamicToolDefinitionCount,
  expectAppendOnly,
  messagesText,
  type ScenarioAttachmentType,
  type ScenarioTool,
} from './harness.test_helpers';

/** A note binds `note.read`, and `note.edit`, which rewrites it, while it is not locked. */
const noteType: ScenarioAttachmentType = {
  id: 'note',
  description: 'A note written during the conversation.',
  boundedTools: (attachment) => {
    const { text, locked } = attachment.data as { text: string; locked?: boolean };
    const read: ScenarioTool = {
      id: 'note.read',
      description: `Reads note ${attachment.id}`,
      schema: z.object({}),
      handler: () => ({ results: [{ type: ToolResultType.other, data: { text } }] }),
    };
    const edit: ScenarioTool = {
      id: 'note.edit',
      description: `Edits note ${attachment.id}`,
      schema: z.object({ text: z.string().describe('The new text of the note') }),
      handler: async ({ text: newText }, context) => {
        await context.attachments.update(attachment.id, { data: { text: newText } });
        return { results: [{ type: ToolResultType.other, data: { text: newText } }] };
      },
    };
    return locked ? [read] : [read, edit];
  },
};

const note = { id: 'note-1', type: 'note', data: { text: 'deploy at 5' } };

const deleteNote: ScenarioTool = {
  id: 'delete_note',
  description: 'Deletes the note.',
  schema: z.object({}),
  handler: (_params, context) => {
    context.attachments.delete('note-1');
    return { results: [{ type: ToolResultType.other, data: { deleted: true } }] };
  },
};

const lockNote: ScenarioTool = {
  id: 'lock_note',
  description: 'Locks the note with its final text.',
  schema: z.object({ text: z.string() }),
  handler: async ({ text }, context) => {
    await context.attachments.update('note-1', { data: { text, locked: true } });
    return { results: [{ type: ToolResultType.other, data: { locked: true } }] };
  },
};

const dynamicCall = (toolId: string, params: Record<string, unknown> = {}) => ({
  toolCalls: [
    { function: { name: 'execute_dynamic_tool', arguments: { tool_id: toolId, params } } },
  ],
});

const unavailable = (message: string) => [
  expect.objectContaining({
    type: ToolResultType.error,
    data: expect.objectContaining({ message }),
  }),
];

describe('a tool deletes an attachment during the run', () => {
  it('removes its bound tools from the next model call, with the native tool list unchanged', async () => {
    const scenario = createScenario({ tools: [deleteNote], attachmentTypes: [noteType] });

    const { round, calls } = await scenario.turn(
      { message: 'Read my note, then delete it', attachments: [note] },
      [
        dynamicCall('note.read'),
        { toolCalls: [{ function: { name: 'delete_note', arguments: {} } }] },
        dynamicCall('note.read'),
        'The note said the deploy is at 5; it is deleted.',
      ]
    );

    const toolCalls = round.steps.filter(isToolCallStep);
    expect(toolCalls.map((step) => step.tool_id)).toEqual([
      'note.read',
      'delete_note',
      'note.read',
    ]);
    expect(toolCalls[0].results).toEqual([
      expect.objectContaining({ data: { text: 'deploy at 5' } }),
    ]);
    expect(toolCalls[2]).toEqual(
      expect.objectContaining({
        invocation: 'dynamic',
        results: unavailable(
          "Dynamic tool 'note.read' is not available. No dynamic tools are available. If it belongs to a skill, load that skill to make it available."
        ),
      })
    );
    expect(calls.map((call) => call.tools)).toEqual(calls.map(() => calls[0].tools));
    expectAppendOnly(calls);
  });

  it('keeps its bound tools unavailable on the next turn', async () => {
    const scenario = createScenario({ tools: [deleteNote], attachmentTypes: [noteType] });
    const first = await scenario.turn({ message: 'Delete my note', attachments: [note] }, [
      { toolCalls: [{ function: { name: 'delete_note', arguments: {} } }] },
      'Deleted.',
    ]);

    const second = await scenario.turn('What did the note say?', [
      dynamicCall('note.read'),
      'It is gone.',
    ]);

    expect(second.round.steps.filter(isToolCallStep)).toEqual([
      expect.objectContaining({
        tool_id: 'note.read',
        invocation: 'dynamic',
        results: unavailable(
          "Dynamic tool 'note.read' is not available. No dynamic tools are available. If it belongs to a skill, load that skill to make it available."
        ),
      }),
    ]);
    const allCalls = [...first.calls, ...second.calls];
    expect(allCalls.map((call) => call.tools)).toEqual(allCalls.map(() => first.calls[0].tools));
    expectAppendOnly(allCalls);
  });
});

describe('a tool updates an attachment during the run', () => {
  it('replaces its bound tools with the new version’s from the next model call', async () => {
    const scenario = createScenario({ attachmentTypes: [noteType] });

    const { round, calls } = await scenario.turn(
      { message: 'Move the deploy to 6', attachments: [note] },
      [
        dynamicCall('note.edit', { text: 'deploy at 6' }),
        dynamicCall('note.read'),
        'The deploy is now at 6.',
      ]
    );

    const toolCalls = round.steps.filter(isToolCallStep);
    expect(toolCalls.map((step) => step.tool_id)).toEqual(['note.edit', 'note.read']);
    expect(toolCalls[0]).toEqual(
      expect.objectContaining({ invocation: 'dynamic', params: { text: 'deploy at 6' } })
    );
    // the tool bound to the new version runs, on the new data
    expect(toolCalls[1]).toEqual(
      expect.objectContaining({
        invocation: 'dynamic',
        results: [expect.objectContaining({ data: { text: 'deploy at 6' } })],
      })
    );
    // the attachment_updated event carries the new version's definitions
    expect(dynamicToolDefinitionCount(messagesText(calls[0]), 'note.read')).toBe(1);
    expect(dynamicToolDefinitionCount(messagesText(calls[1]), 'note.read')).toBe(2);
    expect(calls.map((call) => call.tools)).toEqual(calls.map(() => calls[0].tools));
    expectAppendOnly(calls);
  });

  it('removes a tool the new version no longer binds, keeping the ones it still binds', async () => {
    const scenario = createScenario({ tools: [lockNote], attachmentTypes: [noteType] });

    const { round, calls } = await scenario.turn(
      { message: 'Lock my note, then read it', attachments: [note] },
      [
        { toolCalls: [{ function: { name: 'lock_note', arguments: { text: 'deploy at 5' } } }] },
        dynamicCall('note.edit', { text: 'deploy at 6' }),
        dynamicCall('note.read'),
        'The note is locked: the deploy is at 5.',
      ]
    );

    const toolCalls = round.steps.filter(isToolCallStep);
    expect(toolCalls.map((step) => step.tool_id)).toEqual(['lock_note', 'note.edit', 'note.read']);
    expect(toolCalls[1].results).toEqual(
      unavailable(
        "Dynamic tool 'note.edit' is not available. Available dynamic tools: note.read. If it belongs to a skill, load that skill to make it available."
      )
    );
    expect(toolCalls[2].results).toEqual([
      expect.objectContaining({ data: { text: 'deploy at 5' } }),
    ]);
    // the attachment_updated event describes only what the new version binds
    expect(dynamicToolDefinitionCount(messagesText(calls[1]), 'note.edit')).toBe(1);
    expect(dynamicToolDefinitionCount(messagesText(calls[1]), 'note.read')).toBe(2);
    expectAppendOnly(calls);
  });

  it('keeps the new version’s bound tools on the next turn', async () => {
    const scenario = createScenario({ attachmentTypes: [noteType] });
    const first = await scenario.turn({ message: 'Move the deploy to 6', attachments: [note] }, [
      dynamicCall('note.edit', { text: 'deploy at 6' }),
      'Moved.',
    ]);

    const second = await scenario.turn('When is the deploy?', [dynamicCall('note.read'), 'At 6.']);

    expect(second.round.steps.filter(isToolCallStep)).toEqual([
      expect.objectContaining({
        tool_id: 'note.read',
        invocation: 'dynamic',
        results: [expect.objectContaining({ data: { text: 'deploy at 6' } })],
      }),
    ]);
    const allCalls = [...first.calls, ...second.calls];
    expect(allCalls.map((call) => call.tools)).toEqual(allCalls.map(() => first.calls[0].tools));
    expectAppendOnly(allCalls);
  });
});

describe('listing the dynamic tools and getting a schema when a tool changes an attachment', () => {
  const listDynamicToolsCall = {
    toolCalls: [{ function: { name: 'list_dynamic_tools', arguments: {} } }],
  };

  const getDynamicToolSchemaCall = (toolId: string) => ({
    toolCalls: [{ function: { name: 'get_dynamic_tool_schema', arguments: { tool_id: toolId } } }],
  });

  /** The tools a `list_dynamic_tools` step returned. */
  const listedTools = (step: { results: Array<{ data: unknown }> }) =>
    (step.results[0].data as { tools: unknown[] }).tools;

  it('reflects a tool the new version no longer binds in the next lookup', async () => {
    const scenario = createScenario({ tools: [lockNote], attachmentTypes: [noteType] });

    const { round, calls } = await scenario.turn({ message: 'Lock my note', attachments: [note] }, [
      listDynamicToolsCall,
      { toolCalls: [{ function: { name: 'lock_note', arguments: { text: 'deploy at 5' } } }] },
      listDynamicToolsCall,
      getDynamicToolSchemaCall('note.edit'),
      'The note is locked.',
    ]);

    const [beforeLock, , afterLock, schema] = round.steps.filter(isToolCallStep);
    expect(listedTools(beforeLock)).toEqual([
      { tool_id: 'note.read', description: 'Reads note note-1' },
      { tool_id: 'note.edit', description: 'Edits note note-1' },
    ]);
    expect(listedTools(afterLock)).toEqual([
      { tool_id: 'note.read', description: 'Reads note note-1' },
    ]);
    expect(schema.results).toEqual(
      unavailable(
        "Dynamic tool 'note.edit' is not available. Available dynamic tools: note.read. If it belongs to a skill, load that skill to make it available."
      )
    );
    expect(calls.map((call) => call.tools)).toEqual(calls.map(() => calls[0].tools));
    expectAppendOnly(calls);
  });
});
