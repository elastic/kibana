/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { attachmentTools } from '@kbn/agent-builder-common';
import { sanitizeToolId } from '@kbn/agent-builder-genai-utils/langchain';
import { createScenario, messagesText, type ScenarioAttachmentType } from './harness.test_helpers';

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
  it('points to the saved result when the content is too large to show in full', async () => {
    const scenario = createScenario({ attachmentTypes: [noteType] });

    const { calls } = await scenario.turn(askAboutNote(largeText), [readNote, 'A deploy at 5.']);

    const text = messagesText(calls[1]);
    expect(text).toContain('Output too large');
    expect(text).toContain(savedResultPath);
    expect(text).not.toContain('not recoverable');
  });
});
