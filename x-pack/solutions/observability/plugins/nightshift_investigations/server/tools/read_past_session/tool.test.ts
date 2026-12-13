/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createReadPastSessionTool, MAX_READ_LINES } from './tool';

const SESSION = `${'a'.repeat(32)}.txt`;

describe('nightshift_read_past_session', () => {
  let dir: string;
  const originalDir = process.env.NIGHTSHIFT_TRACE_GREP_DIR;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'read-session-'));
    writeFileSync(
      join(dir, SESSION),
      Array.from({ length: 100 }, (_, index) => `line ${index + 1}`).join('\n') + '\n'
    );
    writeFileSync(join(dir, 'notes.txt'), 'secret');
    process.env.NIGHTSHIFT_TRACE_GREP_DIR = dir;
  });
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
    if (originalDir === undefined) delete process.env.NIGHTSHIFT_TRACE_GREP_DIR;
    else process.env.NIGHTSHIFT_TRACE_GREP_DIR = originalDir;
  });

  const read = async (params: { file_path: string; from_line: number; to_line?: number }) => {
    const tool = createReadPastSessionTool({ getSandboxStart: () => undefined });
    const handlerContext = {} as Parameters<typeof tool.handler>[1];
    return (await tool.handler(params, handlerContext)) as {
      results: Array<{ type: string; data: unknown }>;
    };
  };

  it('reads a range of lines of a session file', async () => {
    const { results } = await read({ file_path: join(dir, SESSION), from_line: 5, to_line: 7 });

    expect(results[0].data).toMatchObject({
      from_line: 5,
      to_line: 7,
      lines: [
        { line: 5, text: 'line 5' },
        { line: 6, text: 'line 6' },
        { line: 7, text: 'line 7' },
      ],
    });
  });

  it('reads at most the maximum number of lines', async () => {
    const { results } = await read({ file_path: join(dir, SESSION), from_line: 1, to_line: 100 });

    expect((results[0].data as { lines: unknown[] }).lines).toHaveLength(MAX_READ_LINES);
  });

  it('refuses files that are not session files in the sessions directory', async () => {
    for (const file_path of [join(dir, 'notes.txt'), '/etc/passwd', `${dir}/../${SESSION}`]) {
      const { results } = await read({ file_path, from_line: 1 });
      expect(results[0].type).toBe('error');
    }
  });
});
