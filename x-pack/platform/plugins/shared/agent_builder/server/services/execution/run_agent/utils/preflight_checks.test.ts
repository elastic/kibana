/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ConverseInput, UserMessageEvent } from '@kbn/agent-builder-common';
import {
  ConversationOriginType,
  ConversationRoundStatus,
  EventActorType,
  TimelineEventType,
} from '@kbn/agent-builder-common';
import { AgentPromptType } from '@kbn/agent-builder-common/agents/prompts';
import { AttachmentType } from '@kbn/agent-builder-common/attachments';
import { createEmptyConversation, createRound } from '../../../../test_utils/conversations';
import {
  abortedExec0Timeline,
  eventsNativeConversation,
  pausedRoundTimeline,
  pausedThenInterruptedResumeTimeline,
} from '../../../../test_utils/timeline';
import { roundsToEvents } from '../../../conversation/client/rounds_to_events';
import { eventsForContext } from './context_timeline';
import { ensureValidInput, hasPromptResponses, hasStandardInput } from './preflight_checks';

describe('preflight_checks', () => {
  const textAttachment = { type: AttachmentType.text, data: { content: 'content' } };

  describe('hasStandardInput', () => {
    it.each<[string, ConverseInput]>([
      ['a message', { message: 'hello' }],
      ['attachments without a message', { attachments: [textAttachment] }],
      ['attachments with an empty message', { message: '', attachments: [textAttachment] }],
    ])('is true for %s', (_, input) => {
      expect(hasStandardInput(input)).toBe(true);
    });

    it.each<[string, ConverseInput]>([
      ['no field at all', {}],
      ['an empty message', { message: '' }],
      ['a whitespace-only message', { message: ' \n\t ' }],
      ['an empty attachment list', { attachments: [] }],
      ['prompt responses only', { prompts: { 'prompt-1': { allow: true } } }],
    ])('is false for %s', (_, input) => {
      expect(hasStandardInput(input)).toBe(false);
    });
  });

  describe('hasPromptResponses', () => {
    it('is true when at least one prompt is answered', () => {
      expect(hasPromptResponses({ prompts: { 'prompt-1': { allow: false } } })).toBe(true);
    });

    it.each<[string, ConverseInput]>([
      ['no prompts field', { message: 'hello' }],
      ['an empty prompts record', { prompts: {} }],
    ])('is false for %s', (_, input) => {
      expect(hasPromptResponses(input)).toBe(false);
    });
  });

  describe('ensureValidInput', () => {
    describe('when last round is completed (or no conversation)', () => {
      it('should not throw when message is provided', () => {
        const input: ConverseInput = { message: 'hello' };

        expect(() => ensureValidInput({ input, timeline: [] })).not.toThrow();
      });

      it('should not throw when attachments are provided', () => {
        const input: ConverseInput = {
          attachments: [{ type: AttachmentType.text, data: { content: 'content' } }],
        };

        expect(() => ensureValidInput({ input, timeline: [] })).not.toThrow();
      });

      it('should not throw when both message and attachments are provided', () => {
        const input: ConverseInput = {
          message: 'hello',
          attachments: [{ type: AttachmentType.text, data: { content: 'content' } }],
        };

        expect(() => ensureValidInput({ input, timeline: [] })).not.toThrow();
      });

      it('should throw when no input is provided', () => {
        const input: ConverseInput = {};

        expect(() => ensureValidInput({ input, timeline: [] })).toThrow(
          /No standard input was provided to continue the conversation/
        );
      });

      it.each([
        ['empty', ''],
        ['whitespace-only', '  \n '],
      ])('should throw when the message is %s', (_, message) => {
        expect(() => ensureValidInput({ input: { message }, timeline: [] })).toThrow(
          /No standard input was provided to continue the conversation/
        );
      });

      it('should not throw when an empty message comes with attachments', () => {
        const input: ConverseInput = {
          message: '',
          attachments: [{ type: AttachmentType.text, data: { content: 'content' } }],
        };

        expect(() => ensureValidInput({ input, timeline: [] })).not.toThrow();
      });

      it('should throw when only empty attachments array is provided', () => {
        const input: ConverseInput = { attachments: [] };

        expect(() => ensureValidInput({ input, timeline: [] })).toThrow(
          /No standard input was provided to continue the conversation/
        );
      });

      it('should not throw with completed round in conversation', () => {
        const conversation = createEmptyConversation({
          rounds: [createRound({ status: ConversationRoundStatus.completed })],
        });
        const input: ConverseInput = { message: 'next message' };

        expect(() =>
          ensureValidInput({ input, timeline: roundsToEvents(conversation) })
        ).not.toThrow();
      });
    });

    describe('when last round is awaiting prompt', () => {
      const createConversationAwaitingPrompt = (...promptIds: string[]) =>
        createEmptyConversation({
          rounds: [
            createRound({
              status: ConversationRoundStatus.awaitingPrompt,
              pending_prompts: promptIds.map((id) => ({
                type: AgentPromptType.confirmation,
                id,
                title: 'Confirm',
                message: 'Do you want to proceed?',
                confirm_text: 'Yes',
                cancel_text: 'No',
              })),
            }),
          ],
        });

      it('takes standard input instead of prompt responses when the run cannot resume', () => {
        const conversation = createConversationAwaitingPrompt('prompt-123');

        expect(() =>
          ensureValidInput({
            input: { message: 'Summarize this conversation' },
            timeline: roundsToEvents(conversation),
            allowResume: false,
          })
        ).not.toThrow();
        expect(() =>
          ensureValidInput({
            input: {},
            timeline: roundsToEvents(conversation),
            allowResume: false,
          })
        ).toThrow(/No standard input was provided to continue the conversation/);
      });

      it('should not throw when prompt response matches pending prompt ID', () => {
        const conversation = createConversationAwaitingPrompt('prompt-123');
        const input: ConverseInput = {
          prompts: {
            'prompt-123': { allow: true },
          },
        };

        expect(() =>
          ensureValidInput({ input, timeline: roundsToEvents(conversation) })
        ).not.toThrow();
      });

      it('should not throw when all prompt responses are provided for multiple prompts', () => {
        const conversation = createConversationAwaitingPrompt('prompt-1', 'prompt-2');
        const input: ConverseInput = {
          prompts: {
            'prompt-1': { allow: true },
            'prompt-2': { allow: false },
          },
        };

        expect(() =>
          ensureValidInput({ input, timeline: roundsToEvents(conversation) })
        ).not.toThrow();
      });

      it('should throw when no prompt response is provided', () => {
        const conversation = createConversationAwaitingPrompt('prompt-123');
        const input: ConverseInput = {};

        expect(() => ensureValidInput({ input, timeline: roundsToEvents(conversation) })).toThrow(
          /Conversation is awaiting prompt responses, but 1 response\(s\) are missing/
        );
      });

      it('should throw when only some prompt responses are provided for multiple prompts', () => {
        const conversation = createConversationAwaitingPrompt('prompt-1', 'prompt-2');
        const input: ConverseInput = {
          prompts: {
            'prompt-1': { allow: true },
          },
        };

        expect(() => ensureValidInput({ input, timeline: roundsToEvents(conversation) })).toThrow(
          /Conversation is awaiting prompt responses, but 1 response\(s\) are missing/
        );
      });

      it('should throw when wrong prompt ID is provided', () => {
        const conversation = createConversationAwaitingPrompt('prompt-123');
        const input: ConverseInput = {
          prompts: {
            'wrong-prompt-id': { allow: true },
          },
        };

        expect(() => ensureValidInput({ input, timeline: roundsToEvents(conversation) })).toThrow(
          /Conversation is awaiting prompt responses, but 1 response\(s\) are missing/
        );
      });

      it('should not treat later user messages as prompt responses', () => {
        const conversation = createConversationAwaitingPrompt('prompt-123');
        const userMessageEvent: UserMessageEvent = {
          id: 'user-message',
          type: TimelineEventType.userMessage,
          created_at: '2026-01-01T00:00:00.000Z',
          actor: {
            type: EventActorType.external,
            id: 'alice',
            full_name: 'Alice',
            origin: { type: ConversationOriginType.Slack },
          },
          data: { message: 'Approved in Slack' },
        };
        const timeline = [...roundsToEvents(conversation), userMessageEvent];
        const input: ConverseInput = { message: 'continue' };

        expect(() => ensureValidInput({ input, timeline })).toThrow(
          /Conversation is awaiting prompt responses, but 1 response\(s\) are missing/
        );
      });

      it('should not throw when prompt response is denied (allow: false)', () => {
        const conversation = createConversationAwaitingPrompt('prompt-123');
        const input: ConverseInput = {
          prompts: {
            'prompt-123': { allow: false },
          },
        };

        expect(() =>
          ensureValidInput({ input, timeline: roundsToEvents(conversation) })
        ).not.toThrow();
      });
    });

    describe('after an interrupted execution', () => {
      it('after an interrupted resume: plain input accepted, prompt-only input rejected', () => {
        const timeline = eventsForContext(
          eventsNativeConversation(pausedThenInterruptedResumeTimeline('r1', ['tc1']))
        );

        expect(() => ensureValidInput({ input: { message: 'again' }, timeline })).not.toThrow();
        expect(() =>
          ensureValidInput({
            input: { prompts: { 'tools.my_tool.confirmation.tc1': { allow: true } } },
            timeline,
          })
        ).toThrow(/No standard input was provided/);
      });

      it('does not mistake an earlier round pause behind an interrupted round for pending', () => {
        const timeline = eventsForContext(
          eventsNativeConversation([
            ...pausedRoundTimeline('r1', ['tc1']),
            ...abortedExec0Timeline('r2', '2026-01-01T00:02:00.000Z'),
          ])
        );

        expect(() => ensureValidInput({ input: { message: 'hi' }, timeline })).not.toThrow();
      });
    });
  });
});
