/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isNonInteractiveDeclinedResult, ToolResultType } from '@kbn/agent-builder-common';
import type { ToolResult } from '@kbn/agent-builder-common';
import { createNonInteractiveDeclinedResult } from '@kbn/agent-builder-server';
import {
  enforceResultSizeLimit,
  hasSizeLimitedResult,
  MAX_TOOL_RESULT_BYTES,
} from './enforce_result_size_limit';

const otherResult = (data: unknown): ToolResult => ({
  tool_result_id: 'result-1',
  type: ToolResultType.other,
  data: data as Record<string, unknown>,
});

const errorResult = (message: string, metadata?: Record<string, unknown>): ToolResult => ({
  tool_result_id: 'error-1',
  type: ToolResultType.error,
  data: { message, metadata },
});

const serializedBytes = (results: ToolResult[]): number =>
  Buffer.byteLength(JSON.stringify({ results }), 'utf8');

describe('enforceResultSizeLimit', () => {
  it('limits a tool call to 200 KB', () => {
    expect(MAX_TOOL_RESULT_BYTES).toBe(200 * 1024);
  });

  it('returns the results unchanged when within the byte limit', () => {
    const results = [otherResult({ hello: 'world' })];

    const limited = enforceResultSizeLimit(results);

    expect(limited.results).toBe(results);
    expect(limited.truncated).toBe(false);
    expect(limited.originalBytes).toBe(serializedBytes(results));
  });

  it('caps a single oversized result into one `other` result with a truncation notice', () => {
    // A single string field larger than the limit guarantees the serialized set exceeds it.
    const results = [otherResult({ text: 'x'.repeat(MAX_TOOL_RESULT_BYTES + 100) })];

    const { results: capped } = enforceResultSizeLimit(results);

    expect(capped).toHaveLength(1);
    expect(capped[0].type).toBe(ToolResultType.other);
    const content = (capped[0].data as { content: string }).content;
    expect(content).toContain('Tool result truncated');
    expect(content).toContain('exceeded the 200 KB storage limit');
    expect(content).toContain('call the tool again with a narrower request');
    // Soft ceiling: content is around the limit (notice + wrapper add a little on top).
    expect(Buffer.byteLength(content, 'utf8')).toBeLessThan(MAX_TOOL_RESULT_BYTES + 1024);
  });

  it('reports the size of the results before they were capped', () => {
    const results = [otherResult({ text: 'é'.repeat(MAX_TOOL_RESULT_BYTES) })];

    const limited = enforceResultSizeLimit(results);

    expect(limited.truncated).toBe(true);
    expect(limited.originalBytes).toBe(serializedBytes(results));
  });

  it('counts multiple results as a whole and caps them together', () => {
    // Two results each ~60% of the limit: individually under, combined over.
    const half = 'y'.repeat(Math.ceil(MAX_TOOL_RESULT_BYTES * 0.6));
    const results = [otherResult({ text: half }), otherResult({ text: half })];

    const { results: capped } = enforceResultSizeLimit(results);

    expect(capped).toHaveLength(1);
    expect(capped[0].type).toBe(ToolResultType.other);
  });

  it('keeps an oversized error an error, with its message', () => {
    const results = [
      errorResult('Command exited with code 1', { stdout: 'x'.repeat(MAX_TOOL_RESULT_BYTES) }),
    ];

    const { results: capped, truncated } = enforceResultSizeLimit(results);

    expect(truncated).toBe(true);
    expect(capped).toHaveLength(1);
    expect(capped[0]).toMatchObject({
      type: ToolResultType.error,
      data: {
        message: 'Command exited with code 1',
        metadata: { content: expect.stringContaining('Tool result truncated') },
      },
    });
  });

  it('shortens an oversized error message', () => {
    const { results: capped } = enforceResultSizeLimit([
      errorResult('x'.repeat(MAX_TOOL_RESULT_BYTES * 2)),
    ]);

    expect(capped[0].type).toBe(ToolResultType.error);
    expect((capped[0].data as { message: string }).message).toMatch(/^x{1000}\.\.\.$/);
  });

  it('keeps an oversized error marked as an auto-declined prompt', () => {
    const { results: capped } = enforceResultSizeLimit([
      createNonInteractiveDeclinedResult('needs the user to confirm it', {
        path: 'x'.repeat(MAX_TOOL_RESULT_BYTES),
      }),
    ]);

    expect(capped).toHaveLength(1);
    expect(isNonInteractiveDeclinedResult(capped[0])).toBe(true);
    expect(hasSizeLimitedResult(capped)).toBe(true);
    expect((capped[0].data as { message: string }).message).toBe('needs the user to confirm it');
  });

  it('caps errors mixed with other results into one `other` result', () => {
    const { results: capped } = enforceResultSizeLimit([
      errorResult('partial failure'),
      otherResult({ text: 'x'.repeat(MAX_TOOL_RESULT_BYTES) }),
    ]);

    expect(capped).toHaveLength(1);
    expect(capped[0].type).toBe(ToolResultType.other);
  });

  it('leaves a result set that is just under the limit unchanged', () => {
    // Keep well clear of the limit accounting for JSON envelope overhead.
    const results = [otherResult({ text: 'z'.repeat(MAX_TOOL_RESULT_BYTES - 1024) })];
    expect(enforceResultSizeLimit(results).results).toBe(results);
  });
});

describe('hasSizeLimitedResult', () => {
  it('recognizes results that were capped', () => {
    const { results } = enforceResultSizeLimit([
      otherResult({ text: 'x'.repeat(MAX_TOOL_RESULT_BYTES + 100) }),
    ]);
    expect(hasSizeLimitedResult(results)).toBe(true);
  });

  it('recognizes errors that were capped', () => {
    const { results } = enforceResultSizeLimit([
      errorResult('failed', { stdout: 'x'.repeat(MAX_TOOL_RESULT_BYTES) }),
    ]);
    expect(hasSizeLimitedResult(results)).toBe(true);
  });

  it('does not flag results that were stored whole', () => {
    expect(hasSizeLimitedResult([errorResult('failed')])).toBe(false);
    expect(hasSizeLimitedResult([otherResult({ content: 'all of it' })])).toBe(false);
    expect(hasSizeLimitedResult([])).toBe(false);
  });
});
