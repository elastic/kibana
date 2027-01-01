/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { ToolingLog } from '@kbn/tooling-log';
import type { RunCommand } from './update_fixer_allowed_hosts';
import { FIXER_WORKFLOW, updateFixerAllowedHosts } from './update_fixer_allowed_hosts';

describe('updateFixerAllowedHosts', () => {
  let repoRoot: string;
  const log = new ToolingLog();

  beforeEach(async () => {
    repoRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'fixer-hosts-'));
  });

  afterEach(async () => {
    await fs.rm(repoRoot, { recursive: true, force: true });
  });

  const writeWorkflow = async (contents: string) => {
    await fs.mkdir(path.dirname(path.join(repoRoot, FIXER_WORKFLOW)), { recursive: true });
    await fs.writeFile(path.join(repoRoot, FIXER_WORKFLOW), contents);
  };

  // Records the commands, and has the hosts writer change the workflow when `newHosts` is set.
  const fakeRun = ({ newHosts, failOn }: { newHosts?: string; failOn?: string } = {}) => {
    const calls: string[] = [];
    const run: RunCommand = async (command, args) => {
      const line = [command, ...args].join(' ');
      calls.push(line);
      if (failOn && line.includes(failOn)) {
        throw new Error('gh: unknown command "aw"');
      }
      if (line.includes('connector_spec_hosts.js') && newHosts) {
        await fs.appendFile(path.join(repoRoot, FIXER_WORKFLOW), newHosts);
      }
    };
    return { run, calls };
  };

  it('does nothing without the fixer workflow', async () => {
    const { run, calls } = fakeRun();
    expect(await updateFixerAllowedHosts({ repoRoot, log, run })).toBe('no_workflow');
    expect(calls).toEqual([]);
  });

  it('does not recompile the lock file when the hosts are unchanged', async () => {
    await writeWorkflow('- docs.example.com\n');
    const { run, calls } = fakeRun();
    expect(await updateFixerAllowedHosts({ repoRoot, log, run })).toBe('unchanged');
    expect(calls).toEqual([
      'node .github/scripts/connector_spec_hosts.js --write .github/workflows/update-connector-fixer.md',
    ]);
  });

  it('recompiles the lock file with the pinned gh-aw when the hosts changed', async () => {
    await writeWorkflow('- docs.example.com\n');
    const { run, calls } = fakeRun({ newHosts: '- docs.dynatrace.com\n' });
    expect(await updateFixerAllowedHosts({ repoRoot, log, run })).toBe('updated');
    expect(calls).toEqual([
      'node .github/scripts/connector_spec_hosts.js --write .github/workflows/update-connector-fixer.md',
      'node scripts/ensure_gh_aw_version.js',
      'gh aw compile update-connector-fixer --no-check-update',
    ]);
  });

  it('keeps the new hosts and says what to run when recompiling fails', async () => {
    await writeWorkflow('- docs.example.com\n');
    const { run } = fakeRun({ newHosts: '- docs.dynatrace.com\n', failOn: 'gh aw compile' });
    await expect(updateFixerAllowedHosts({ repoRoot, log, run })).rejects.toThrow(
      'Run `node scripts/ensure_gh_aw_version.js && gh aw compile update-connector-fixer --no-check-update`, then commit both files.'
    );
    expect(await fs.readFile(path.join(repoRoot, FIXER_WORKFLOW), 'utf8')).toContain(
      'docs.dynatrace.com'
    );
  });
});
