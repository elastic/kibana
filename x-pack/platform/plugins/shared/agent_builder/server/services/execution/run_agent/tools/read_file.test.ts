/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createReadFileTool } from './read_file';
import { FilesystemService } from '../../filesystem/filesystem_service';
import { WorkspaceVolume } from '../../filesystem/workspace_volume';
import { MemoryVolume } from '../../runner/store/memory_volume';
import type { IWorkspaceClient } from '../../../workspaces';

const makeService = async () => {
  const workspaceClient: jest.Mocked<IWorkspaceClient> = {
    load: jest.fn().mockResolvedValue(undefined),
    save: jest.fn().mockResolvedValue(undefined),
  };
  const workspaceVolume = new WorkspaceVolume({ workspaceClient });
  const service = new FilesystemService({
    workspaceVolume,
    toolResultsSource: new MemoryVolume(),
    skillsSource: new MemoryVolume(),
  });
  await service.init();
  return service;
};

import type { ExternalWorkspaceFs } from '@kbn/agent-builder-server/runner';

interface StandardReturn {
  results: Array<{
    type: string;
    data: {
      content?: string;
      path?: string;
      truncated?: boolean;
      start_line?: number;
      end_line?: number;
      total_lines?: number;
      message?: string;
    };
  }>;
}

describe('read_file', () => {
  it('reads workspace files', async () => {
    const service = await makeService();
    await service.getFilesystem().writeFile('/workspace/note.txt', 'hi there');
    const tool = createReadFileTool({ filesystemService: service });
    const out = (await tool.handler(
      { path: '/workspace/note.txt' },
      {} as never
    )) as StandardReturn;
    expect(out.results[0].data.content).toBe('hi there');
    expect(out.results[0].data.path).toBe('/workspace/note.txt');
    expect(out.results[0].data.truncated).toBeUndefined();
  });

  it('returns an error result when the path is missing', async () => {
    const service = await makeService();
    const tool = createReadFileTool({ filesystemService: service });
    const out = (await tool.handler(
      { path: '/workspace/missing.txt' },
      {} as never
    )) as StandardReturn;
    expect(out.results[0].type).toBe('error');
  });

  it('truncates very large file contents', async () => {
    const service = await makeService();
    await service.getFilesystem().writeFile('/workspace/huge.txt', 'x'.repeat(200_000));
    const tool = createReadFileTool({ filesystemService: service });
    const out = (await tool.handler(
      { path: '/workspace/huge.txt' },
      {} as never
    )) as StandardReturn;
    expect(out.results[0].data.truncated).toBe(true);
  });

  it('supports 1-indexed start_line/end_line ranges', async () => {
    const service = await makeService();
    await service.getFilesystem().writeFile('/workspace/lines.txt', 'a\nb\nc\nd\ne\n');
    const tool = createReadFileTool({ filesystemService: service });
    const out = (await tool.handler(
      { path: '/workspace/lines.txt', start_line: 2, end_line: 4 },
      {} as never
    )) as StandardReturn;
    expect(out.results[0].type).toBe('other');
    expect(out.results[0].data).toEqual({
      path: '/workspace/lines.txt',
      content: 'b\nc\nd',
      start_line: 2,
      end_line: 4,
      total_lines: 5,
    });
  });

  it('routes /tool_calls and /skills to RAM stores and everything else to externalWorkspaceFs without mounting /workspace', async () => {
    const toolResultsSource = new MemoryVolume();
    toolResultsSource.add({
      type: 'file',
      path: '/slack_read_1/result.json',
      content: { plain_text: '{"ok":true}', raw: { ok: true } },
      metadata: { token_count: 4 },
    });
    const skillsSource = new MemoryVolume();
    skillsSource.add({
      type: 'file',
      path: '/debug/SKILL.md',
      content: { plain_text: '# Debug skill', raw: '# Debug skill' },
      metadata: { token_count: 3 },
    });
    const externalWorkspaceFs: jest.Mocked<ExternalWorkspaceFs> = {
      readFile: jest.fn().mockResolvedValue('sandbox file contents'),
      listFiles: jest.fn().mockResolvedValue([]),
    };
    const service = new FilesystemService({
      externalWorkspaceFs,
      toolResultsSource,
      skillsSource,
    });
    await service.init();

    // No ES/VFS /workspace mount exists in MountableFs when externalWorkspaceFs is used.
    await expect(service.getFilesystem().exists('/workspace')).resolves.toBe(false);

    const tool = createReadFileTool({ filesystemService: service });

    const tcOut = (await tool.handler(
      { path: '/tool_calls/slack_read_1/result.json' },
      {} as never
    )) as StandardReturn;
    expect(tcOut.results[0].data.content).toBe('{"ok":true}');
    expect(externalWorkspaceFs.readFile).not.toHaveBeenCalled();

    const skillOut = (await tool.handler(
      { path: '/skills/debug/SKILL.md' },
      {} as never
    )) as StandardReturn;
    expect(skillOut.results[0].data.content).toBe('# Debug skill');
    expect(externalWorkspaceFs.readFile).not.toHaveBeenCalled();

    const wsOut = (await tool.handler(
      { path: '/workspace/wiki/README.md' },
      {} as never
    )) as StandardReturn;
    expect(wsOut.results[0].data.content).toBe('sandbox file contents');
    expect(externalWorkspaceFs.readFile).toHaveBeenCalledWith('/workspace/wiki/README.md', {
      toolCallId: undefined,
    });
  });
});
