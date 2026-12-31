/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { attachmentTools } from '@kbn/agent-builder-common';
import { sanitizeToolId } from '@kbn/agent-builder-genai-utils/langchain';
import {
  createScenario,
  expectAppendOnly,
  messagesText,
  type ScenarioAttachmentType,
} from './harness.test_helpers';

const noteType: ScenarioAttachmentType = { id: 'note', description: 'A note.' };

const readNote = {
  toolCalls: [
    {
      function: {
        name: sanitizeToolId(attachmentTools.read),
        arguments: { attachment_id: 'note-1' },
      },
    },
  ],
};

const askAboutNote = (text: string) => ({
  message: 'What does my note say?',
  attachments: [{ id: 'note-1', type: 'note', data: { text } }],
});

/** About 30k tokens: over both the tool result length limit and the substitution thresholds. */
const largeText = 'deploy at 5 '.repeat(10_000);

const savedResultPath = `/tool_calls/${sanitizeToolId(attachmentTools.read)}_`;

describe('the agent reads an attachment', () => {
  it('sends the content unchanged on the next turn, so the prompt cache prefix holds', async () => {
    const scenario = createScenario({ attachmentTypes: [noteType] });

    const first = await scenario.turn(askAboutNote('deploy at 5'), [
      readNote,
      'The deploy is at 5.',
    ]);
    const second = await scenario.turn('Are you sure?', ['Yes, your note says so.']);

    expect(messagesText(second.calls[0])).toContain('deploy at 5');
    expectAppendOnly([...first.calls, ...second.calls]);
  });

  it('points to the saved result when the content is too large to show in full', async () => {
    const scenario = createScenario({ attachmentTypes: [noteType] });

    const { calls } = await scenario.turn(askAboutNote(largeText), [readNote, 'A deploy at 5.']);

    const text = messagesText(calls[1]);
    expect(text).toContain('Output too large');
    expect(text).toContain(savedResultPath);
    expect(text).not.toContain('not recoverable');
  });

  it('replaces a large content with a file reference on the next turn', async () => {
    const scenario = createScenario({ attachmentTypes: [noteType] });

    await scenario.turn(askAboutNote(largeText), [readNote, 'A deploy at 5.']);
    const { calls } = await scenario.turn('Are you sure?', ['Yes.']);

    const text = messagesText(calls[0]);
    expect(text).toContain('The result has been stored in the virtual file system');
    expect(text).toContain(savedResultPath);
    expect(text).not.toContain('deploy at 5 deploy at 5');
  });
});
