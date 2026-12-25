/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { existsSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import * as connectorsSpecs from './all_specs';
import type { ConnectorSpec } from './connector_spec';

const TOOL_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;
const SPECS_DIRECTORY = join(__dirname, 'specs');

const allSpecs = Object.values(connectorsSpecs) as ConnectorSpec[];
const specsWithMcpTools = allSpecs.filter(({ mcpTools }) => mcpTools !== undefined);

// Specs whose directory holds a committed `tools/list` snapshot of the vendor's MCP server.
const snapshots = readdirSync(SPECS_DIRECTORY)
  .map((directory) => ({
    directory,
    snapshotPath: join(SPECS_DIRECTORY, directory, 'vendor_api', 'snapshots', 'mcp.mcp.json'),
  }))
  .filter(({ snapshotPath }) => existsSync(snapshotPath));

describe('connector spec mcpTools', () => {
  it('is declared by at least one spec', () => {
    expect(specsWithMcpTools.length).toBeGreaterThan(0);
  });

  it.each(specsWithMcpTools.map((spec) => [spec.metadata.id, spec] as const))(
    '%s lists unique tool names for a callTool action',
    (_id, spec) => {
      const tools = spec.mcpTools ?? [];

      expect(spec.actions.callTool).toBeDefined();
      expect(new Set(tools).size).toBe(tools.length);
      expect(tools.filter((tool) => !TOOL_NAME_PATTERN.test(tool))).toEqual([]);
    }
  );

  it.each(snapshots.map((entry) => [entry.directory, entry.snapshotPath] as const))(
    '%s lists every tool in its committed vendor snapshot',
    async (directory, snapshotPath) => {
      const specModule = (await import(`./specs/${directory}/${directory}`)) as Record<
        string,
        ConnectorSpec
      >;
      const [spec] = Object.values(specModule).filter(({ metadata }) => metadata !== undefined);
      if (!spec.actions.callTool) return;

      const { tools } = JSON.parse(readFileSync(snapshotPath, 'utf8')) as {
        tools: Array<{ name: string }>;
      };
      expect(spec.mcpTools).toBeDefined();
      expect(tools.filter(({ name }) => !spec.mcpTools?.includes(name))).toEqual([]);
    }
  );
});
