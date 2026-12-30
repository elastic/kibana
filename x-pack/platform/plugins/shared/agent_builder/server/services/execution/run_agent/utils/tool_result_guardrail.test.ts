/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolResultType } from '@kbn/agent-builder-common';
import type { ToolResult } from '@kbn/agent-builder-common';
import { estimateTokens } from '@kbn/agent-builder-genai-utils/tools/utils/token_count';
import {
  getToolCallDirPath,
  getToolCallEntryAbsolutePath,
} from '../../runner/store/volumes/tool_results/utils';
import {
  enforceResultSizeLimit,
  MAX_TOOL_RESULT_BYTES,
} from '../../runner/utils/enforce_result_size_limit';
import { buildGuardedToolContent } from './tool_result_guardrail';

const otherResult = (data: unknown): ToolResult => ({
  tool_result_id: 'result-1',
  type: ToolResultType.other,
  data: data as Record<string, unknown>,
});

describe('buildGuardedToolContent', () => {
  it('counts only the JSON payload of a single other result against the budget', () => {
    const results = [otherResult({ hello: 'world' })];
    const content = buildGuardedToolContent({
      results,
      toolId: 'my_tool',
      toolCallId: 'call-1',
      maxTokens: estimateTokens(JSON.stringify(results[0].data)),
    });

    expect(content).toBe('{"hello":"world"}');
  });

  it.each(['', 'line one\n"line two"\\'])('renders a single text result verbatim: %p', (text) => {
    const content = buildGuardedToolContent({
      results: [{ tool_result_id: 'r1', type: ToolResultType.text, data: { content: text } }],
      toolId: 'my_tool',
      toolCallId: 'call-1',
      maxTokens: 20_000,
    });
    expect(content).toBe(text);
  });

  it('keeps the envelope for a specialized singleton and for mixed results', () => {
    const error = { tool_result_id: 'r1', type: ToolResultType.error, data: { message: 'oops' } };
    const text = { tool_result_id: 'r2', type: ToolResultType.text, data: { content: 'partial' } };
    for (const results of [[error], [text, error]]) {
      const content = buildGuardedToolContent({
        results,
        toolId: 'my_tool',
        toolCallId: 'call-1',
        maxTokens: 20_000,
      });
      expect(content).toBe(JSON.stringify({ results }));
    }
  });

  it('links oversized text to the plain text file', () => {
    const content = buildGuardedToolContent({
      results: [
        { tool_result_id: 'r1', type: ToolResultType.text, data: { content: 'a'.repeat(500) } },
      ],
      toolId: 'my_tool',
      toolCallId: 'call-1',
      maxTokens: 50,
    });
    expect(content).toContain('/tool_calls/my_tool_call-1/result.txt');
    expect(content).toContain('a'.repeat(200));
    expect(content).not.toContain('a'.repeat(201));
  });

  it('links a single oversized result directly to the result file', () => {
    const huge = 'x'.repeat(500 * 4); // ~500 tokens
    const results = [otherResult({ text: huge })];

    const content = buildGuardedToolContent({
      results,
      toolId: 'my_tool',
      toolCallId: 'call-1',
      maxTokens: 100,
    });

    const { content: message } = JSON.parse(content);
    const expectedFilePath = '/tool_calls/my_tool_call-1/result.json';
    expect(message).toContain('Output too large');
    expect(message).toContain('tokens');
    // The single-result case links directly to the result file, not the directory.
    expect(message).toContain(expectedFilePath);
    expect(message).toContain('`read_file`');
    expect(message).not.toContain('`list_files`');
    expect(message).toContain('Preview (first 100 tokens):');
  });

  it('counts multiple results as a whole, merges them, and points at the directory (no single file to link to)', () => {
    const results = [
      otherResult({ text: 'a'.repeat(200) }),
      otherResult({ text: 'b'.repeat(200) }),
    ];
    // Individually each result is small, but combined they exceed a tiny budget.
    const content = buildGuardedToolContent({
      results,
      toolId: 'my_tool',
      toolCallId: 'call-1',
      maxTokens: 50,
    });

    const { content: message } = JSON.parse(content);
    const expectedDirPath = getToolCallEntryAbsolutePath(
      getToolCallDirPath({ toolId: 'my_tool', toolCallId: 'call-1' })
    );
    expect(message).toContain(expectedDirPath);
    expect(message).toContain('`list_files`');
    expect(message).toContain('`read_file`');
  });

  it('leaves multiple results untouched when their combined size is under budget', () => {
    const results = [otherResult({ text: 'a' }), otherResult({ text: 'b' })];
    const content = buildGuardedToolContent({
      results,
      toolId: 'my_tool',
      toolCallId: 'call-1',
      maxTokens: 20_000,
    });

    expect(content).toEqual(JSON.stringify({ results }));
  });

  it('never truncates when maxTokens is Infinity, regardless of size', () => {
    const huge = 'x'.repeat(100_000);
    const results = [otherResult({ text: huge })];

    const content = buildGuardedToolContent({
      results,
      toolId: 'my_tool',
      toolCallId: 'call-1',
      maxTokens: Infinity,
    });

    expect(content).toEqual(JSON.stringify(results[0].data));
  });

  it('omits the recovery pointer and explains why for tools excluded from the filestore', () => {
    const huge = 'x'.repeat(500 * 4);
    const results = [otherResult({ text: huge })];

    const content = buildGuardedToolContent({
      results,
      toolId: 'read_file',
      toolCallId: 'call-1',
      maxTokens: 100,
    });

    const { content: message } = JSON.parse(content);
    expect(message).toContain('not recoverable');
    expect(message).not.toContain('list_files');
    expect(message).not.toContain('read_file');
  });

  it('does not promise the full result when the storage limit already cut it', () => {
    const { results } = enforceResultSizeLimit([
      otherResult({ text: 'x'.repeat(MAX_TOOL_RESULT_BYTES * 2) }),
    ]);

    const content = buildGuardedToolContent({
      results,
      toolId: 'my_tool',
      toolCallId: 'call-1',
      maxTokens: 100,
    });

    const { content: message } = JSON.parse(content);
    expect(message).not.toContain('full, untruncated');
    expect(message).toContain(
      'Only the first part of the result (the rest exceeded the storage limit) was saved to the virtual filesystem at'
    );
    expect(message).toContain('/tool_calls/my_tool_call-1/result.json');
    expect(message).toContain('`read_file`');
  });

  it('preview text is capped at maxTokens tokens worth of the stringified results', () => {
    const huge = 'x'.repeat(2000);
    const results = [otherResult({ text: huge })];

    const content = buildGuardedToolContent({
      results,
      toolId: 'my_tool',
      toolCallId: 'call-1',
      maxTokens: 50,
    });

    const { content: message } = JSON.parse(content);
    // preview is the tail-end of the message; sanity-check total token estimate isn't
    // wildly larger than the budget (some wrapper text overhead is expected and acceptable).
    expect(estimateTokens(message)).toBeLessThan(200);
  });
});
