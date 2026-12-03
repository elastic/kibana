/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AgentExecutionMode } from '@kbn/agent-builder-common';
import { AgentPromptType } from '@kbn/agent-builder-common/agents/prompts';
import { createAskUserQuestionTool } from './ask_user_question';

describe('createAskUserQuestionTool', () => {
  const tool = createAskUserQuestionTool();
  const sampleQuestions = [
    {
      question: 'Pick a color',
      options: [{ label: 'red' }, { label: 'blue' }],
      multi_select: false,
    },
  ];

  it('returns an ask_user_question prompt with a fresh prompt_id in interactive mode', async () => {
    const ctx: any = { executionMode: AgentExecutionMode.conversation };
    const result = await tool.handler({ questions: sampleQuestions }, ctx);

    expect(result).toMatchObject({
      prompt: {
        type: AgentPromptType.ask_user_question,
        questions: sampleQuestions,
      },
    });
    expect((result as any).prompt.id).toEqual(expect.any(String));
    expect((result as any).prompt.id.length).toBeGreaterThan(0);
  });

  it('returns a different prompt_id on each call', async () => {
    const ctx: any = { executionMode: AgentExecutionMode.conversation };
    const a = await tool.handler({ questions: sampleQuestions }, ctx);
    const b = await tool.handler({ questions: sampleQuestions }, ctx);
    expect((a as any).prompt.id).not.toEqual((b as any).prompt.id);
  });

  it('returns an error result (no prompt) in standalone mode', async () => {
    const ctx: any = { executionMode: AgentExecutionMode.standalone };
    const result = await tool.handler({ questions: sampleQuestions }, ctx);

    expect(result).not.toHaveProperty('prompt');
    expect(result).toHaveProperty('results');
    const results = (result as any).results;
    expect(results).toHaveLength(1);
    expect(JSON.stringify(results[0])).toMatch(/standalone/i);
  });

  describe('file questions', () => {
    it('should accept a file question without options', () => {
      const result = tool.schema.safeParse({
        questions: [
          {
            question: 'Upload your Sentinel rules export',
            response_type: 'file',
          },
        ],
      });

      expect(result.success).toBe(true);
      expect(result.data?.questions[0]).toMatchObject({
        response_type: 'file',
        options: [],
        multi_select: false,
      });
    });

    it('should reject a select question without options', () => {
      const result = tool.schema.safeParse({
        questions: [{ question: 'Pick a color', options: [] }],
      });

      expect(result.success).toBe(false);
    });

    it('should reject a question with an unknown response_type', () => {
      const result = tool.schema.safeParse({
        questions: [
          { question: 'Pick a color', response_type: 'number', options: [{ label: 'red' }] },
        ],
      });

      expect(result.success).toBe(false);
    });

    it('should prompt a file question in interactive mode', async () => {
      const ctx: any = { executionMode: AgentExecutionMode.conversation };
      const fileQuestion = {
        question: 'Upload your Sentinel rules export',
        response_type: 'file' as const,
        options: [],
        multi_select: false,
      };
      const result = await tool.handler({ questions: [fileQuestion] }, ctx);

      expect(result).toMatchObject({
        prompt: {
          type: AgentPromptType.ask_user_question,
          questions: [fileQuestion],
        },
      });
    });
  });
});
