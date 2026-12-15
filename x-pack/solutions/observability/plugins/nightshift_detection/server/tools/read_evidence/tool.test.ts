/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ToolHandlerContext } from '@kbn/agent-builder-server';
import { CaseRunRegistry } from '../../agents/detection_triager/case_run_registry';
import {
  EXECUTION_ID,
  FOUND_QUERY,
  caseRunState,
  fakeReader,
  foundRows,
  runContextOf,
} from '../../test_utils/triager_case';
import { createReadEvidenceTool, readEvidenceInputSchema } from './tool';

const setup = (stateOverrides = {}) => {
  const registry = new CaseRunRegistry();
  const state = caseRunState(stateOverrides);
  registry.register(EXECUTION_ID, state);
  const tool = createReadEvidenceTool({ registry });
  const read = async (evidenceId: string, executionId: string = EXECUTION_ID) => {
    const output = await tool.handler({ evidence_id: evidenceId }, {
      runContext: runContextOf(executionId),
    } as unknown as ToolHandlerContext);
    return 'results' in output ? output.results[0].data : undefined;
  };
  return { state, read };
};

describe('read_evidence', () => {
  it('returns the rows of a found item with their row refs, from the run reader without a second query', async () => {
    const reader = fakeReader(foundRows([{ message: 'boom' }, { message: 'bang' }]));
    const { state, read } = setup({ reader });

    expect(await read('E1')).toEqual({
      status: 'found',
      evidence_id: 'E1',
      rows: [
        { row_ref: 'E1#1', row: { message: 'boom' } },
        { row_ref: 'E1#2', row: { message: 'bang' } },
      ],
    });
    expect(state.returnedRows).toEqual({ E1: 2 });
    expect(reader.reads).toBe(1);
  });

  it('asks the reader for the item query, not for text the model gave', async () => {
    const reader = {
      ...fakeReader(foundRows([])),
      read: jest.fn().mockResolvedValue(foundRows([])),
    };
    const { read } = setup({ reader });

    await read('E1');

    expect(reader.read).toHaveBeenCalledWith(FOUND_QUERY);
  });

  it.each([
    ['an unknown id', 'E9', { status: 'unknown_evidence', evidence_id: 'E9' }],
    ['an empty item', 'E2', { status: 'empty', evidence_id: 'E2' }],
    ['an errored item', 'E3', { status: 'error', evidence_id: 'E3', reason: 'timeout' }],
    ['a skipped item', 'E4', { status: 'skipped', evidence_id: 'E4', reason: 'case_budget' }],
  ])('returns a typed result, not a throw, for %s', async (_name, id, expected) => {
    const { read, state } = setup();

    expect(await read(id)).toEqual(expected);
    expect(state.returnedRows).toEqual({});
  });

  it('returns capped after the per-case tool call cap', async () => {
    const { read } = setup({ toolCallsLeft: 1 });

    expect(await read('E1')).toMatchObject({ status: 'found' });
    expect(await read('E1')).toEqual({ status: 'capped', cap: 'case_tool_calls' });
  });

  it('returns capped when the run is out of evidence queries', async () => {
    const reader = fakeReader({ result: 'skipped', reason: 'query_cap' });
    const { read } = setup({ reader });

    expect(await read('E1')).toEqual({ status: 'capped', cap: 'run_queries' });
  });

  it('returns unknown_evidence for a run that has no registered case', async () => {
    const { read } = setup();

    expect(await read('E1', 'another-execution')).toEqual({
      status: 'unknown_evidence',
      evidence_id: 'E1',
    });
  });

  it('takes an evidence id and nothing else, and bounds it', () => {
    expect(readEvidenceInputSchema.safeParse({ evidence_id: 'E1' }).success).toBe(true);
    expect(readEvidenceInputSchema.safeParse({ evidence_id: 'E'.repeat(65) }).success).toBe(false);
    expect(readEvidenceInputSchema.safeParse({ evidence_id: '' }).success).toBe(false);
  });
});
