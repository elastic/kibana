/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ConversationRoundStepType, ToolResultType } from '@kbn/agent-builder-common';
import {
  compactInvestigationTranscript,
  investigationRoundTranscriptSource,
  prepareInvestigationTranscript,
  type CompactableConversation,
} from './compact_investigation_transcript';

const query = 'FROM logs | WHERE error.type : "OutOfMemoryError"';

const conversation = (): CompactableConversation =>
  ({
    id: 'investigation-1',
    title: 'Checkout failures',
    rounds: [
      {
        input: { message: 'Why did checkout fail?' },
        steps: [
          {
            type: ConversationRoundStepType.reasoning,
            reasoning: 'Look at the logs first.',
          },
          {
            type: ConversationRoundStepType.toolCall,
            tool_call_id: 'call-1',
            tool_id: 'platform.core.esql',
            params: { query },
            results: [
              {
                tool_result_id: 'result-1',
                type: ToolResultType.query,
                data: { esql: query },
              },
            ],
          },
          {
            type: ConversationRoundStepType.toolCall,
            tool_call_id: 'call-2',
            tool_id: 'platform.core.esql',
            params: { query },
            results: [
              {
                tool_result_id: 'result-2',
                type: ToolResultType.esqlResults,
                data: { query, values: [[1], [2]] },
              },
            ],
          },
          {
            type: ConversationRoundStepType.toolCall,
            tool_call_id: 'call-3',
            tool_id: 'sandbox.write_file',
            params: { path: 'notes.md', content: 'x'.repeat(800) },
            results: [],
          },
        ],
        response: { message: 'The checkout service ran out of memory.' },
      },
    ],
  }) as CompactableConversation;

describe('compactInvestigationTranscript', () => {
  it('keeps the request, the query, and the final answer, and drops the duplicate payload', () => {
    const transcript = compactInvestigationTranscript(conversation());

    expect(transcript).toContain('Why did checkout fail?');
    expect(transcript).toContain(query);
    expect(transcript).toContain('The checkout service ran out of memory.');
    expect(transcript).toContain('Tool platform.core.esql (repeated)');
    expect(transcript.match(/params:/g)).toHaveLength(2);
    expect(transcript).toContain('[omitted 800 chars]');
    expect(transcript).not.toContain('x'.repeat(800));
    expect(transcript).not.toContain('Look at the logs first.');
  });
});

describe('investigationRoundTranscriptSource', () => {
  it('keeps only the round that just finished', () => {
    const source = conversation();
    source.rounds[0].id = 'round-1';
    source.rounds.push({
      id: 'round-2',
      input: { message: 'Look at memory metrics.' },
      steps: [],
      response: { message: 'The JVM heap was full.' },
    });

    const selected = investigationRoundTranscriptSource(source, 'round-2');
    const transcript = compactInvestigationTranscript(selected!);

    expect(transcript).toContain('Look at memory metrics.');
    expect(transcript).toContain('The JVM heap was full.');
    expect(transcript).not.toContain('Why did checkout fail?');
  });

  it('returns nothing when that round is not saved yet', () => {
    expect(investigationRoundTranscriptSource(conversation(), 'round-2')).toBeUndefined();
  });
});

describe('prepareInvestigationTranscript', () => {
  it('returns the structural transcript when it fits', async () => {
    const writeBrief = jest.fn();

    const prepared = await prepareInvestigationTranscript({
      conversation: conversation(),
      budget: 90_000,
      writeBrief,
    });

    expect(prepared.compacted).toBe(false);
    expect(prepared.transcript).toContain(query);
    expect(writeBrief).not.toHaveBeenCalled();
  });

  it('returns a bounded brief when the structural transcript is over budget', async () => {
    const writeBrief = jest.fn(async () => 'y'.repeat(200));

    const prepared = await prepareInvestigationTranscript({
      conversation: conversation(),
      budget: 80,
      writeBrief,
    });

    expect(prepared.compacted).toBe(true);
    expect(prepared.transcript).toHaveLength(80);
    expect(writeBrief).toHaveBeenCalledTimes(1);
  });
});
