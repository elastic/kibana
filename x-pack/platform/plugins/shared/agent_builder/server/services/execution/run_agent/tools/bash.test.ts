/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { BashExecResult, IBashService } from '@kbn/agent-builder-server/runner';
import { createToolScopeMock } from '../../../../test_utils';
import { SAFEGUARD_TOKEN_COUNT } from '../bash/output_truncation';
import { createBashTool } from './bash';

describe('bash tool', () => {
  it('delegates to BashService.exec with the command and the tool scope of the call', async () => {
    const exec = jest
      .fn<Promise<BashExecResult>, Parameters<IBashService['exec']>>()
      .mockResolvedValue({
        stdout: 'ok\n',
        stderr: '',
        exit_code: 0,
      });
    const bashService = { exec } as unknown as IBashService;
    const tool = createBashTool({ bashService });
    const handler = tool.handler;
    const toolScope = createToolScopeMock();
    const result = (await handler({ command: 'echo ok' }, { toolScope } as never)) as {
      results: Array<{ type: string; data: BashExecResult }>;
    };
    expect(exec).toHaveBeenCalledWith('echo ok', { toolScope });
    expect(result.results).toHaveLength(1);
    expect(result.results[0].type).toBe('other');
    expect(result.results[0].data).toEqual({
      stdout: 'ok\n',
      stderr: '',
      exit_code: 0,
    });
  });

  it('returns an error result when the command exits non-zero with stderr output', async () => {
    const execResult: BashExecResult = {
      stdout: 'partial\n',
      stderr: 'boom\n',
      exit_code: 2,
    };
    const exec = jest
      .fn<Promise<BashExecResult>, Parameters<IBashService['exec']>>()
      .mockResolvedValue(execResult);
    const bashService = { exec } as unknown as IBashService;
    const tool = createBashTool({ bashService });
    const result = (await tool.handler({ command: 'do-it' }, {} as never)) as {
      results: Array<{ type: string; data: { message: string; metadata: BashExecResult } }>;
    };
    expect(result.results).toHaveLength(1);
    expect(result.results[0].type).toBe('error');
    expect(result.results[0].data.message).toBe('Command exited with code 2');
    expect(result.results[0].data.metadata).toEqual(execResult);
  });

  it('returns an other result when the command exits non-zero without stderr (e.g. grep no match)', async () => {
    const exec = jest
      .fn<Promise<BashExecResult>, Parameters<IBashService['exec']>>()
      .mockResolvedValue({
        stdout: '',
        stderr: '',
        exit_code: 1,
      });
    const bashService = { exec } as unknown as IBashService;
    const tool = createBashTool({ bashService });
    const result = (await tool.handler({ command: 'grep foo file' }, {} as never)) as {
      results: Array<{ type: string; data: BashExecResult }>;
    };
    expect(result.results).toHaveLength(1);
    expect(result.results[0].type).toBe('other');
    expect(result.results[0].data.exit_code).toBe(1);
  });

  it('raises the tool-result length guardrail budget to cover its own worst case', () => {
    const bashService = { exec: jest.fn() } as unknown as IBashService;
    const tool = createBashTool({ bashService });
    // stdout and stderr are each capped independently at SAFEGUARD_TOKEN_COUNT.
    expect(tool.maxResultTokens).toBe(SAFEGUARD_TOKEN_COUNT * 2);
  });
});
