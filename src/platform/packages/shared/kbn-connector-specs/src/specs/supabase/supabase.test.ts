/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { Supabase } from './supabase';

const mockCallTool = jest.fn();
const mockListTools = jest.fn();

jest.mock('../../lib/mcp/with_mcp_client', () => ({
  withMcpClient: jest.fn(async (_ctx: unknown, fn: (mcp: unknown) => Promise<unknown>) => {
    return fn({ callTool: mockCallTool, listTools: mockListTools });
  }),
}));

type ActionName = keyof typeof Supabase.actions;

const parse = (action: ActionName, raw: Record<string, unknown>) =>
  Supabase.actions[action].input.parse(raw);

const run = (action: ActionName, raw: Record<string, unknown>) =>
  Supabase.actions[action].handler(mockContext, parse(action, raw));

const jsonContent = (data: unknown) => [{ type: 'text', text: JSON.stringify(data) }];

const PROJECT = 'abcdefghijklmnopqrst';

const mockContext = {
  client: {},
  log: { error: jest.fn(), debug: jest.fn() },
  config: { serverUrl: 'https://mcp.supabase.com/mcp?read_only=true' },
} as unknown as ActionContext;

describe('Supabase', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCallTool.mockResolvedValue({ content: jsonContent({ ok: true }) });
    mockListTools.mockResolvedValue({
      tools: [{ name: 'list_projects' }, { name: 'execute_sql' }],
    });
  });

  describe('metadata and config', () => {
    it('supports Agent Builder and Workflows', () => {
      expect(Supabase.metadata.id).toBe('.supabase');
      expect(Supabase.metadata.supportedFeatureIds).toEqual(['workflows', 'agentBuilder']);
    });

    it('defaults the server URL to the read-only hosted MCP server', () => {
      const config = Supabase.schema?.parse({});
      expect(config).toEqual({ serverUrl: 'https://mcp.supabase.com/mcp?read_only=true' });
    });

    it('gives every tool action a scope', () => {
      for (const [name, action] of Object.entries(Supabase.actions)) {
        expect({ name, isTool: action.isTool, hasScope: Boolean(action.scope) }).toEqual({
          name,
          isTool: true,
          hasScope: true,
        });
      }
    });
  });

  describe('account actions', () => {
    it('listOrganizations calls list_organizations and returns the parsed result', async () => {
      const organizations = [{ id: 'org-1', slug: 'acme', name: 'Acme' }];
      mockCallTool.mockResolvedValue({ content: jsonContent({ organizations }) });

      const result = await run('listOrganizations', {});

      expect(mockCallTool).toHaveBeenCalledWith({ name: 'list_organizations', arguments: {} });
      expect(result).toEqual({ organizations });
    });

    it('listProjects calls list_projects and returns the parsed result', async () => {
      const projects = [{ id: PROJECT, ref: PROJECT, name: 'prod', status: 'ACTIVE_HEALTHY' }];
      mockCallTool.mockResolvedValue({ content: jsonContent({ projects }) });

      const result = await run('listProjects', {});

      expect(mockCallTool).toHaveBeenCalledWith({ name: 'list_projects', arguments: {} });
      expect(result).toEqual({ projects });
    });

    it('getProject sends the project ref as id', async () => {
      await run('getProject', { projectId: PROJECT });
      expect(mockCallTool).toHaveBeenCalledWith({
        name: 'get_project',
        arguments: { id: PROJECT },
      });
    });
  });

  describe('database actions', () => {
    it('listTables sends the server defaults for the arguments its tools/list marks required', async () => {
      await run('listTables', { projectId: PROJECT });
      expect(mockCallTool).toHaveBeenCalledWith({
        name: 'list_tables',
        arguments: { project_id: PROJECT, schemas: ['public'], verbose: false },
      });
    });

    it('listTables passes schemas, including an empty list, and verbose', async () => {
      await run('listTables', { projectId: PROJECT, schemas: [], verbose: true });
      expect(mockCallTool).toHaveBeenCalledWith({
        name: 'list_tables',
        arguments: { project_id: PROJECT, schemas: [], verbose: true },
      });
    });

    it('listMigrations sends the project id', async () => {
      await run('listMigrations', { projectId: PROJECT });
      expect(mockCallTool).toHaveBeenCalledWith({
        name: 'list_migrations',
        arguments: { project_id: PROJECT },
      });
    });

    it('executeSql sends the query and returns the server result', async () => {
      mockCallTool.mockResolvedValue({ content: jsonContent({ result: '[{"count":3}]' }) });

      const result = await run('executeSql', {
        projectId: PROJECT,
        query: 'select count(*) from public.orders',
      });

      expect(mockCallTool).toHaveBeenCalledWith({
        name: 'execute_sql',
        arguments: { project_id: PROJECT, query: 'select count(*) from public.orders' },
      });
      expect(result).toEqual({ result: '[{"count":3}]' });
    });

    it('executeSql propagates a tool error instead of returning it as a result', async () => {
      mockCallTool.mockRejectedValue(
        new Error(
          "Error calling tool 'execute_sql': cannot execute DELETE in a read-only transaction"
        )
      );

      await expect(
        run('executeSql', { projectId: PROJECT, query: 'delete from public.orders' })
      ).rejects.toThrow('read-only transaction');
    });
  });

  describe('debugging actions', () => {
    it('getIssues passes type and severity', async () => {
      await run('getIssues', { projectId: PROJECT, type: 'security', severity: 'warning' });
      expect(mockCallTool).toHaveBeenCalledWith({
        name: 'get_issues',
        arguments: { project_id: PROJECT, type: 'security', severity: 'warning' },
      });
    });

    it('getIssues sends the server defaults for type and severity when not set', async () => {
      await run('getIssues', { projectId: PROJECT });
      expect(mockCallTool).toHaveBeenCalledWith({
        name: 'get_issues',
        arguments: { project_id: PROJECT, type: 'all', severity: 'info' },
      });
    });

    it('queryLogs maps the timestamps to the server parameter names', async () => {
      await run('queryLogs', {
        projectId: PROJECT,
        sql: 'select distinct source from logs',
        timestampStart: '2026-12-01T08:00:00Z',
        timestampEnd: '2026-12-01T20:00:00+01:00',
      });
      expect(mockCallTool).toHaveBeenCalledWith({
        name: 'query_logs',
        arguments: {
          project_id: PROJECT,
          sql: 'select distinct source from logs',
          iso_timestamp_start: '2026-12-01T08:00:00Z',
          iso_timestamp_end: '2026-12-01T20:00:00+01:00',
        },
      });
    });

    it('queryLogs omits timestamps when not set', async () => {
      await run('queryLogs', { projectId: PROJECT, sql: 'select 1' });
      expect(mockCallTool).toHaveBeenCalledWith({
        name: 'query_logs',
        arguments: { project_id: PROJECT, sql: 'select 1' },
      });
    });
  });

  describe('edge function and docs actions', () => {
    it('listEdgeFunctions sends the project id', async () => {
      await run('listEdgeFunctions', { projectId: PROJECT });
      expect(mockCallTool).toHaveBeenCalledWith({
        name: 'list_edge_functions',
        arguments: { project_id: PROJECT },
      });
    });

    it('getEdgeFunction sends the slug as function_slug', async () => {
      await run('getEdgeFunction', { projectId: PROJECT, functionSlug: 'send-email' });
      expect(mockCallTool).toHaveBeenCalledWith({
        name: 'get_edge_function',
        arguments: { project_id: PROJECT, function_slug: 'send-email' },
      });
    });

    it('searchDocs sends the query as graphql_query', async () => {
      const query = '{ searchDocs(query: "rls", limit: 2) { nodes { title href } } }';
      await run('searchDocs', { graphqlQuery: query });
      expect(mockCallTool).toHaveBeenCalledWith({
        name: 'search_docs',
        arguments: { graphql_query: query },
      });
    });
  });

  describe('MCP escape hatches', () => {
    it('listTools returns the server tools', async () => {
      const result = await run('listTools', {});
      expect(result).toEqual([{ name: 'list_projects' }, { name: 'execute_sql' }]);
    });

    it('callTool forwards the name and arguments and returns the raw content', async () => {
      const content = jsonContent({ extensions: [] });
      mockCallTool.mockResolvedValue({ content });

      const result = await run('callTool', {
        name: 'list_extensions',
        arguments: { project_id: PROJECT },
      });

      expect(mockCallTool).toHaveBeenCalledWith({
        name: 'list_extensions',
        arguments: { project_id: PROJECT },
      });
      expect(result).toEqual(content);
    });
  });

  describe('input validation', () => {
    it.each([
      ['a valid ref', PROJECT, true],
      ['uppercase letters', 'ABCDEFGHIJKLMNOPQRST', false],
      ['digits', 'abcdefghijklmnopqrs1', false],
      ['19 characters', 'abcdefghijklmnopqrs', false],
      ['21 characters', 'abcdefghijklmnopqrstu', false],
      ['a path segment', '../abcdefghijklmnopq', false],
      ['a project URL', 'https://abcdefghijklmnopqrst.supabase.co', false],
    ])('projectId: %s', (_label, projectId, valid) => {
      expect(Supabase.actions.getProject.input.safeParse({ projectId }).success).toBe(valid);
    });

    it.each([
      ['a hyphenated slug', 'send-email', true],
      ['an underscored slug', 'hello_world2', true],
      ['a slash', 'send/email', false],
      ['a space', 'send email', false],
      ['an empty string', '', false],
      ['101 characters', 'a'.repeat(101), false],
    ])('functionSlug: %s', (_label, functionSlug, valid) => {
      expect(
        Supabase.actions.getEdgeFunction.input.safeParse({ projectId: PROJECT, functionSlug })
          .success
      ).toBe(valid);
    });

    it.each([
      ['public', 'public', true],
      ['an underscored name', '_private_2', true],
      ['a name that needs quoting in SQL', 'tenant-eu', true],
      ['a leading digit', '1schema', true],
      ['63 bytes', 'a'.repeat(63), true],
      ['64 bytes', 'a'.repeat(64), false],
      ['32 two-byte characters (64 bytes)', 'é'.repeat(32), false],
      ['an empty string', '', false],
    ])('listTables schema name: %s', (_label, schema, valid) => {
      expect(
        Supabase.actions.listTables.input.safeParse({ projectId: PROJECT, schemas: [schema] })
          .success
      ).toBe(valid);
    });

    it('rejects a log window timestamp without a time zone', () => {
      expect(
        Supabase.actions.queryLogs.input.safeParse({
          projectId: PROJECT,
          sql: 'select 1',
          timestampStart: '2026-12-01T08:00:00',
        }).success
      ).toBe(false);
    });

    it('rejects SQL over 100,000 characters', () => {
      expect(
        Supabase.actions.executeSql.input.safeParse({
          projectId: PROJECT,
          query: 'x'.repeat(100001),
        }).success
      ).toBe(false);
    });

    it('rejects an unknown getIssues type', () => {
      expect(
        Supabase.actions.getIssues.input.safeParse({ projectId: PROJECT, type: 'cost' }).success
      ).toBe(false);
    });
  });

  describe('test handler', () => {
    it('reports the number of tools on success', async () => {
      const result = await Supabase.test?.handler(mockContext);
      expect(result).toEqual({ message: 'Connected. 2 tools available.' });
    });

    it('fails when the server rejects the token', async () => {
      mockListTools.mockRejectedValue(new Error('401 Unauthorized'));
      await expect(Supabase.test?.handler(mockContext)).rejects.toThrow('401');
    });
  });
});
