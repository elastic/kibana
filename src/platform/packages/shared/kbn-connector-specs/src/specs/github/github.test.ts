/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { generateSecretsSchemaFromSpec } from '../../lib/generate_secrets_schema_from_spec';
import { getSandboxHosts } from '../../get_sandbox_hosts';
import { GithubConnector } from './github';

// Mock withMcpClient so action handlers don't need a real MCP transport.
// The mock immediately invokes the callback with a fake McpClient.
const mockCallTool = jest.fn();
const mockListTools = jest.fn();

jest.mock('../../lib/mcp/with_mcp_client', () => ({
  withMcpClient: jest.fn(async (_ctx: unknown, fn: (mcp: unknown) => Promise<unknown>) => {
    return fn({ callTool: mockCallTool, listTools: mockListTools });
  }),
}));

// Mock HTTP client methods for REST actions that call ctx.client directly.
const mockGet = jest.fn();
const mockPost = jest.fn();
const mockPatch = jest.fn();
const mockPut = jest.fn();

// Helper: parse raw input through the action schema the way the framework does,
// so Zod defaults are applied before the handler receives the input.
const parse = <K extends keyof typeof GithubConnector.actions>(
  action: K,
  raw: Record<string, unknown>
) => GithubConnector.actions[action].input.parse(raw);

describe('GithubConnector', () => {
  const mockContext = {
    client: {
      get: mockGet,
      post: mockPost,
      patch: mockPatch,
      put: mockPut,
    },
    log: {},
    config: { serverUrl: 'https://api.githubcopilot.com/mcp/' },
  } as unknown as ActionContext;

  const mockJson = { ok: true };
  const mockContent = [{ type: 'text', text: JSON.stringify(mockJson) }];

  const mockWriteResponse = {
    id: 1,
    number: 42,
    html_url: 'https://github.com/elastic/kibana/issues/42',
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockCallTool.mockResolvedValue({ content: mockContent });
    mockListTools.mockResolvedValue({ tools: [{ name: 'get_me' }, { name: 'search_code' }] });
    mockGet.mockResolvedValue({ data: [], headers: {} });
    mockPost.mockResolvedValue({ data: mockWriteResponse });
    mockPatch.mockResolvedValue({ data: mockWriteResponse });
    mockPut.mockResolvedValue({ data: mockWriteResponse });
  });

  describe('auth', () => {
    it('supports bearer auth labeled as Personal Access Token (PAT)', () => {
      const bearerType = GithubConnector.auth?.types.find(
        (t) => typeof t === 'object' && t.type === 'bearer'
      );
      expect(bearerType).toEqual(
        expect.objectContaining({
          type: 'bearer',
          supportsSandbox: true,
          overrides: expect.objectContaining({ label: 'Personal Access Token (PAT)' }),
        })
      );
    });

    it('declares the GitHub API and git hosts and the configured MCP server host as sandbox hosts', () => {
      expect(getSandboxHosts(GithubConnector.sandbox, {})).toEqual([
        'api.github.com',
        'api.githubcopilot.com',
        'github.com',
      ]);
      expect(
        getSandboxHosts(GithubConnector.sandbox, { serverUrl: 'https://mcp.ghe.example.com/mcp/' })
      ).toEqual(['api.github.com', 'api.githubcopilot.com', 'github.com', 'mcp.ghe.example.com']);
    });

    it('existing connectors with bearer auth still pass schema validation', () => {
      const schema = generateSecretsSchemaFromSpec(GithubConnector.auth, {
        isEarsEnabled: true,
        isEarsExperimentalEnabled: true,
      });
      const result = schema.safeParse({ authType: 'bearer', token: 'some-legacy-token' });
      expect(result.success).toBe(true);
    });

    it('supports oauth_authorization_code with correct GitHub defaults', () => {
      const oauthType = GithubConnector.auth?.types.find(
        (t) => typeof t === 'object' && t.type === 'oauth_authorization_code'
      );
      expect(oauthType).toBeDefined();
      expect(oauthType).toMatchObject({
        type: 'oauth_authorization_code',
        defaults: {
          authorizationUrl: 'https://github.com/login/oauth/authorize',
          tokenUrl: 'https://github.com/login/oauth/access_token',
          scope: 'repo',
        },
      });
    });
  });

  describe('getMe action', () => {
    it('calls get_me tool and returns content', async () => {
      const result = await GithubConnector.actions.getMe.handler(mockContext, {});

      expect(mockCallTool).toHaveBeenCalledWith({ name: 'get_me', arguments: {} });
      expect(result).toEqual(mockJson);
    });
  });

  describe('searchCode action', () => {
    it('applies default pagination when omitted', async () => {
      const input = parse('searchCode', { query: 'elastic' });
      await GithubConnector.actions.searchCode.handler(mockContext, input);

      expect(mockCallTool).toHaveBeenCalledWith({
        name: 'search_code',
        arguments: { query: 'elastic', page: 1, perPage: 10 },
      });
    });

    it('passes custom page and perPage', async () => {
      await GithubConnector.actions.searchCode.handler(mockContext, {
        query: 'elastic',
        page: 2,
        perPage: 5,
      });

      expect(mockCallTool).toHaveBeenCalledWith({
        name: 'search_code',
        arguments: { query: 'elastic', page: 2, perPage: 5 },
      });
    });
  });

  describe('searchRepositories action', () => {
    it('applies default pagination when omitted', async () => {
      const input = parse('searchRepositories', { query: 'kibana' });
      await GithubConnector.actions.searchRepositories.handler(mockContext, input);

      expect(mockCallTool).toHaveBeenCalledWith({
        name: 'search_repositories',
        arguments: { query: 'kibana', page: 1, perPage: 10 },
      });
    });
  });

  describe('searchIssues action', () => {
    it('applies defaults for order, sort, and pagination when omitted', async () => {
      const input = parse('searchIssues', { query: 'bug' });
      await GithubConnector.actions.searchIssues.handler(mockContext, input);

      expect(mockCallTool).toHaveBeenCalledWith({
        name: 'search_issues',
        arguments: { query: 'bug', order: 'desc', sort: 'created', page: 1, perPage: 10 },
      });
    });

    it('passes custom order and sort', async () => {
      const input = parse('searchIssues', { query: 'bug', order: 'asc', sort: 'updated' });
      await GithubConnector.actions.searchIssues.handler(mockContext, input);

      expect(mockCallTool).toHaveBeenCalledWith({
        name: 'search_issues',
        arguments: { query: 'bug', order: 'asc', sort: 'updated', page: 1, perPage: 10 },
      });
    });
  });

  describe('searchPullRequests action', () => {
    it('applies defaults when omitted', async () => {
      const input = parse('searchPullRequests', { query: 'fix memory leak' });
      await GithubConnector.actions.searchPullRequests.handler(mockContext, input);

      expect(mockCallTool).toHaveBeenCalledWith({
        name: 'search_pull_requests',
        arguments: {
          query: 'fix memory leak',
          order: 'desc',
          sort: 'created',
          page: 1,
          perPage: 10,
        },
      });
    });
  });

  describe('searchUsers action', () => {
    it('applies default pagination when omitted', async () => {
      const input = parse('searchUsers', { query: 'torvalds' });
      await GithubConnector.actions.searchUsers.handler(mockContext, input);

      expect(mockCallTool).toHaveBeenCalledWith({
        name: 'search_users',
        arguments: { query: 'torvalds', page: 1, perPage: 10 },
      });
    });
  });

  describe('listIssues action', () => {
    it('applies defaults for state and perPage when omitted', async () => {
      const input = parse('listIssues', { owner: 'elastic', repo: 'kibana' });
      await GithubConnector.actions.listIssues.handler(mockContext, input);

      expect(mockCallTool).toHaveBeenCalledWith({
        name: 'list_issues',
        arguments: {
          owner: 'elastic',
          repo: 'kibana',
          state: 'OPEN',
          perPage: 10,
          after: undefined,
        },
      });
    });

    it('passes cursor and state overrides', async () => {
      await GithubConnector.actions.listIssues.handler(mockContext, {
        owner: 'elastic',
        repo: 'kibana',
        state: 'closed',
        perPage: 5,
        after: 'cursor123',
      });

      expect(mockCallTool).toHaveBeenCalledWith({
        name: 'list_issues',
        arguments: {
          owner: 'elastic',
          repo: 'kibana',
          state: 'CLOSED',
          perPage: 5,
          after: 'cursor123',
        },
      });
    });

    it('lists both states by leaving state out, which the tool has no value for', async () => {
      await GithubConnector.actions.listIssues.handler(mockContext, {
        owner: 'elastic',
        repo: 'kibana',
        state: 'all',
        perPage: 10,
      });

      expect(mockCallTool).toHaveBeenCalledWith({
        name: 'list_issues',
        arguments: {
          owner: 'elastic',
          repo: 'kibana',
          state: undefined,
          perPage: 10,
          after: undefined,
        },
      });
    });
  });

  describe('listPullRequests action', () => {
    it('applies defaults for state and paging when omitted', async () => {
      const input = parse('listPullRequests', { owner: 'elastic', repo: 'kibana' });
      await GithubConnector.actions.listPullRequests.handler(mockContext, input);

      expect(mockCallTool).toHaveBeenCalledWith({
        name: 'list_pull_requests',
        arguments: {
          owner: 'elastic',
          repo: 'kibana',
          state: 'open',
          page: 1,
          perPage: 10,
        },
      });
    });
  });

  describe('listCommits action', () => {
    it('applies default paging when omitted', async () => {
      const input = parse('listCommits', { owner: 'elastic', repo: 'kibana' });
      await GithubConnector.actions.listCommits.handler(mockContext, input);

      expect(mockCallTool).toHaveBeenCalledWith({
        name: 'list_commits',
        arguments: {
          owner: 'elastic',
          repo: 'kibana',
          sha: undefined,
          page: 1,
          perPage: 10,
        },
      });
    });
  });

  describe('listBranches action', () => {
    it('applies default paging when omitted', async () => {
      const input = parse('listBranches', { owner: 'elastic', repo: 'kibana' });
      await GithubConnector.actions.listBranches.handler(mockContext, input);

      expect(mockCallTool).toHaveBeenCalledWith({
        name: 'list_branches',
        arguments: { owner: 'elastic', repo: 'kibana', page: 1, perPage: 10 },
      });
    });
  });

  describe('listReleases action', () => {
    it('applies default paging when omitted', async () => {
      const input = parse('listReleases', { owner: 'elastic', repo: 'kibana' });
      await GithubConnector.actions.listReleases.handler(mockContext, input);

      expect(mockCallTool).toHaveBeenCalledWith({
        name: 'list_releases',
        arguments: { owner: 'elastic', repo: 'kibana', page: 1, perPage: 10 },
      });
    });
  });

  describe('listTags action', () => {
    it('applies default paging when omitted', async () => {
      const input = parse('listTags', { owner: 'elastic', repo: 'kibana' });
      await GithubConnector.actions.listTags.handler(mockContext, input);

      expect(mockCallTool).toHaveBeenCalledWith({
        name: 'list_tags',
        arguments: { owner: 'elastic', repo: 'kibana', page: 1, perPage: 10 },
      });
    });
  });

  describe('getCommit action', () => {
    it('calls get_commit with all required args', async () => {
      await GithubConnector.actions.getCommit.handler(mockContext, {
        owner: 'elastic',
        repo: 'kibana',
        sha: 'abc123',
      });

      expect(mockCallTool).toHaveBeenCalledWith({
        name: 'get_commit',
        arguments: { owner: 'elastic', repo: 'kibana', sha: 'abc123' },
      });
    });
  });

  describe('getLatestRelease action', () => {
    it('calls get_latest_release', async () => {
      await GithubConnector.actions.getLatestRelease.handler(mockContext, {
        owner: 'elastic',
        repo: 'kibana',
      });

      expect(mockCallTool).toHaveBeenCalledWith({
        name: 'get_latest_release',
        arguments: { owner: 'elastic', repo: 'kibana' },
      });
    });
  });

  describe('pullRequestRead action', () => {
    it('defaults method to get', async () => {
      const input = parse('pullRequestRead', { owner: 'elastic', repo: 'kibana', pullNumber: 42 });
      await GithubConnector.actions.pullRequestRead.handler(mockContext, input);

      expect(mockCallTool).toHaveBeenCalledWith({
        name: 'pull_request_read',
        arguments: { owner: 'elastic', repo: 'kibana', pullNumber: 42, method: 'get' },
      });
    });

    it('passes get_diff method', async () => {
      await GithubConnector.actions.pullRequestRead.handler(mockContext, {
        owner: 'elastic',
        repo: 'kibana',
        pullNumber: 42,
        method: 'get_diff',
      });

      expect(mockCallTool).toHaveBeenCalledWith({
        name: 'pull_request_read',
        arguments: { owner: 'elastic', repo: 'kibana', pullNumber: 42, method: 'get_diff' },
      });
    });

    it('passes get_review_comments method', async () => {
      await GithubConnector.actions.pullRequestRead.handler(mockContext, {
        owner: 'elastic',
        repo: 'kibana',
        pullNumber: 42,
        method: 'get_review_comments',
      });

      expect(mockCallTool).toHaveBeenCalledWith({
        name: 'pull_request_read',
        arguments: {
          owner: 'elastic',
          repo: 'kibana',
          pullNumber: 42,
          method: 'get_review_comments',
        },
      });
    });
  });

  describe('getFileContents action', () => {
    it('calls get_file_contents with required args', async () => {
      await GithubConnector.actions.getFileContents.handler(mockContext, {
        owner: 'elastic',
        repo: 'kibana',
        path: 'README.md',
      });

      expect(mockCallTool).toHaveBeenCalledWith({
        name: 'get_file_contents',
        arguments: { owner: 'elastic', repo: 'kibana', path: 'README.md', ref: undefined },
      });
    });

    it('passes optional ref', async () => {
      await GithubConnector.actions.getFileContents.handler(mockContext, {
        owner: 'elastic',
        repo: 'kibana',
        path: 'src/index.ts',
        ref: 'main',
      });

      expect(mockCallTool).toHaveBeenCalledWith({
        name: 'get_file_contents',
        arguments: { owner: 'elastic', repo: 'kibana', path: 'src/index.ts', ref: 'main' },
      });
    });
  });

  describe('getIssue action', () => {
    it('calls issue_read with required args', async () => {
      await GithubConnector.actions.getIssue.handler(mockContext, {
        owner: 'elastic',
        repo: 'kibana',
        issueNumber: 123,
      });

      expect(mockCallTool).toHaveBeenCalledWith({
        name: 'issue_read',
        arguments: { owner: 'elastic', repo: 'kibana', issue_number: 123, method: 'get' },
      });
    });
  });

  describe('getIssueComments action', () => {
    it('calls get_issue_comments with required args', async () => {
      await GithubConnector.actions.getIssueComments.handler(mockContext, {
        owner: 'elastic',
        repo: 'kibana',
        issueNumber: 123,
      });

      expect(mockCallTool).toHaveBeenCalledWith({
        name: 'issue_read',
        arguments: { owner: 'elastic', repo: 'kibana', issue_number: 123, method: 'get_comments' },
      });
    });
  });

  describe('input bounds', () => {
    const repo = { owner: 'elastic', repo: 'kibana' };

    it('accepts titles up to the 256 characters GitHub allows', () => {
      expect(() => parse('createIssue', { ...repo, title: 'a'.repeat(256) })).not.toThrow();
      expect(() => parse('createIssue', { ...repo, title: 'a'.repeat(257) })).toThrow();
      expect(() =>
        parse('createPullRequest', { ...repo, title: 'a'.repeat(256), head: 'f', base: 'main' })
      ).not.toThrow();
    });

    it('limits assignees to the 10 GitHub allows', () => {
      const logins = (n: number) => Array.from({ length: n }, (_, i) => `user${i}`);
      expect(() =>
        parse('addAssignee', { ...repo, issueNumber: 1, assignees: logins(10) })
      ).not.toThrow();
      expect(() =>
        parse('addAssignee', { ...repo, issueNumber: 1, assignees: logins(11) })
      ).toThrow();
    });

    it('accepts merge commit messages longer than 2,000 characters', () => {
      expect(() =>
        parse('mergePullRequest', { ...repo, pullNumber: 1, commitMessage: 'a'.repeat(10000) })
      ).not.toThrow();
    });

    it('accepts Base64 content larger than 100,000 characters', () => {
      expect(() =>
        parse('createOrUpdateFile', {
          ...repo,
          path: 'big.txt',
          message: 'add',
          content: 'A'.repeat(1_500_000),
        })
      ).not.toThrow();
    });

    it('bounds file contents at 100 MB once Base64-decoded', () => {
      const write = (bytes: number) =>
        GithubConnector.actions.createOrUpdateFile.input.safeParse({
          ...repo,
          path: 'big.bin',
          message: 'add',
          content: Buffer.alloc(bytes).toString('base64'),
        }).success;
      const maxBytes = 100 * 1024 * 1024;
      expect(write(maxBytes)).toBe(true);
      expect(write(maxBytes + 1)).toBe(false);
    });

    it('bounds workflow_dispatch inputs by the 65,535 character payload of all inputs together', () => {
      const dispatch = (inputs: Record<string, string>) =>
        GithubConnector.actions.triggerWorkflow.input.safeParse({
          ...repo,
          workflowId: 'ci.yml',
          ref: 'main',
          inputs,
        }).success;
      const overhead = JSON.stringify({ payload: '' }).length;
      expect(dispatch({ payload: 'a'.repeat(65_535 - overhead) })).toBe(true);
      expect(dispatch({ payload: 'a'.repeat(65_536 - overhead) })).toBe(false);
      expect(dispatch({ first: 'a'.repeat(40_000), second: 'b'.repeat(40_000) })).toBe(false);
    });
  });

  describe('getIssueTimeline action', () => {
    const timelineEvents = [
      { id: 1, event: 'subscribed', created_at: '2026-08-18T12:00:00Z', actor: { login: 'dev' } },
      {
        id: 2,
        event: 'labeled',
        created_at: '2026-08-18T12:01:00Z',
        actor: { login: 'octocat' },
        label: { name: 'impact:medium' },
      },
    ];

    it('is a read tool', () => {
      expect(GithubConnector.actions.getIssueTimeline).toEqual(
        expect.objectContaining({ isTool: true, scope: 'read' })
      );
    });

    it('GETs the timeline of the issue with the default paging', async () => {
      await GithubConnector.actions.getIssueTimeline.handler(
        mockContext,
        parse('getIssueTimeline', { owner: 'elastic', repo: 'kibana', issueNumber: 10 })
      );

      expect(mockGet).toHaveBeenCalledWith(
        'https://api.github.com/repos/elastic/kibana/issues/10/timeline',
        {
          params: { page: 1, per_page: 100 },
          headers: { 'X-GitHub-Api-Version': '2022-11-28' },
        }
      );
    });

    it('passes a custom page and page size', async () => {
      await GithubConnector.actions.getIssueTimeline.handler(
        mockContext,
        parse('getIssueTimeline', {
          owner: 'elastic',
          repo: 'kibana',
          issueNumber: 10,
          page: 3,
          perPage: 50,
        })
      );

      expect(mockGet).toHaveBeenCalledWith(expect.any(String), {
        params: { page: 3, per_page: 50 },
        headers: { 'X-GitHub-Api-Version': '2022-11-28' },
      });
    });

    it('URL-encodes the owner and the repository', async () => {
      await GithubConnector.actions.getIssueTimeline.handler(
        mockContext,
        parse('getIssueTimeline', { owner: 'el/astic', repo: 'ki bana', issueNumber: 10 })
      );

      expect(mockGet).toHaveBeenCalledWith(
        'https://api.github.com/repos/el%2Fastic/ki%20bana/issues/10/timeline',
        expect.any(Object)
      );
    });

    it('returns the normalized events with the paging of the response', async () => {
      mockGet.mockResolvedValue({
        data: timelineEvents,
        headers: {
          link: '<https://api.github.com/repositories/1/issues/10/timeline?page=2>; rel="next"',
        },
      });

      const result = await GithubConnector.actions.getIssueTimeline.handler(
        mockContext,
        parse('getIssueTimeline', { owner: 'elastic', repo: 'kibana', issueNumber: 10 })
      );

      expect(result).toEqual({
        events: [
          { id: 1, event: 'subscribed', createdAt: '2026-08-18T12:00:00Z', actor: 'dev' },
          {
            id: 2,
            event: 'labeled',
            createdAt: '2026-08-18T12:01:00Z',
            actor: 'octocat',
            label: 'impact:medium',
          },
        ],
        page: 1,
        nextPage: 2,
        lastPage: null,
        hasMore: true,
      });
    });

    it('keeps only the requested event types', async () => {
      mockGet.mockResolvedValue({ data: timelineEvents, headers: {} });

      const result = await GithubConnector.actions.getIssueTimeline.handler(
        mockContext,
        parse('getIssueTimeline', {
          owner: 'elastic',
          repo: 'kibana',
          issueNumber: 10,
          eventTypes: ['labeled'],
        })
      );

      expect(result).toEqual({
        events: [expect.objectContaining({ id: 2, event: 'labeled' })],
        page: 1,
        nextPage: null,
        lastPage: 1,
        hasMore: false,
      });
    });

    it.each([
      ['a perPage above 100', { perPage: 101 }, /perPage/],
      ['a perPage below 1', { perPage: 0 }, /perPage/],
      ['a fractional perPage', { perPage: 10.5 }, /perPage/],
      ['a page below 1', { page: 0 }, /page/],
      ['a fractional page', { page: 1.5 }, /page/],
      ['an issue number below 1', { issueNumber: 0 }, /issueNumber/],
      ['a fractional issue number', { issueNumber: 10.5 }, /issueNumber/],
    ])('rejects %s', (_name, override, message) => {
      expect(() =>
        parse('getIssueTimeline', {
          owner: 'elastic',
          repo: 'kibana',
          issueNumber: 10,
          ...override,
        })
      ).toThrow(message);
    });

    it('asks GitHub to leave out the excluded event types', async () => {
      await GithubConnector.actions.getIssueTimeline.handler(
        mockContext,
        parse('getIssueTimeline', {
          owner: 'elastic',
          repo: 'kibana',
          issueNumber: 10,
          excludeEventTypes: ['subscribed', 'mentioned'],
        })
      );

      expect(mockGet).toHaveBeenCalledWith(expect.any(String), {
        params: { page: 1, per_page: 100, exclude: 'subscribed,mentioned' },
        headers: { 'X-GitHub-Api-Version': '2022-11-28' },
      });
    });

    it('does not send exclude when no event type is excluded', async () => {
      await GithubConnector.actions.getIssueTimeline.handler(
        mockContext,
        parse('getIssueTimeline', { owner: 'elastic', repo: 'kibana', issueNumber: 10 })
      );

      const [, { params }] = mockGet.mock.calls[0];
      expect(params).not.toHaveProperty('exclude');
    });

    it('does not swallow request failures', async () => {
      mockGet.mockRejectedValue(new Error('Request failed with status code 404'));

      await expect(
        GithubConnector.actions.getIssueTimeline.handler(
          mockContext,
          parse('getIssueTimeline', { owner: 'elastic', repo: 'kibana', issueNumber: 10 })
        )
      ).rejects.toThrow('Request failed with status code 404');
    });

    it('rejects an unbounded list of event types', () => {
      expect(() =>
        parse('getIssueTimeline', {
          owner: 'elastic',
          repo: 'kibana',
          issueNumber: 10,
          eventTypes: Array.from({ length: 51 }, () => 'labeled'),
        })
      ).toThrow(/eventTypes/);
    });

    it('rejects an unbounded list of excluded event types', () => {
      expect(() =>
        parse('getIssueTimeline', {
          owner: 'elastic',
          repo: 'kibana',
          issueNumber: 10,
          excludeEventTypes: Array.from({ length: 51 }, () => 'subscribed'),
        })
      ).toThrow(/excludeEventTypes/);
    });
  });

  describe('listTools action', () => {
    it('returns the list of available tools', async () => {
      const result = await GithubConnector.actions.listTools.handler(mockContext, {});

      expect(mockListTools).toHaveBeenCalled();
      expect(result).toEqual([{ name: 'get_me' }, { name: 'search_code' }]);
    });
  });

  describe('callTool action', () => {
    it('calls the named tool with provided arguments', async () => {
      const result = await GithubConnector.actions.callTool.handler(mockContext, {
        name: 'search_code',
        arguments: { query: 'elastic', page: 1, perPage: 5 },
      });

      expect(mockCallTool).toHaveBeenCalledWith({
        name: 'search_code',
        arguments: { query: 'elastic', page: 1, perPage: 5 },
      });
      expect(result).toEqual(mockContent);
    });

    it('calls the named tool with no arguments when omitted', async () => {
      await GithubConnector.actions.callTool.handler(mockContext, { name: 'get_me' });

      expect(mockCallTool).toHaveBeenCalledWith({
        name: 'get_me',
        arguments: {},
      });
    });
  });

  describe('test handler', () => {
    const testSpec = GithubConnector.test;

    it('returns empty object on successful connection', async () => {
      const result = await testSpec.handler(mockContext);

      expect(mockListTools).toHaveBeenCalled();
      expect(result).toEqual({});
    });

    it('propagates errors thrown by withMcpClient', async () => {
      const { withMcpClient } = jest.requireMock('../../lib/mcp/with_mcp_client');
      withMcpClient.mockRejectedValueOnce(new Error('connection refused'));

      await expect(testSpec.handler(mockContext)).rejects.toThrow('connection refused');
    });
  });

  describe('createIssue action', () => {
    it('POSTs to the issues endpoint with title and optional fields', async () => {
      const result = await GithubConnector.actions.createIssue.handler(mockContext, {
        owner: 'elastic',
        repo: 'kibana',
        title: 'Bug: something broken',
        body: 'Steps to reproduce...',
        assignees: ['octocat'],
        labels: ['bug'],
      });

      expect(mockPost).toHaveBeenCalledWith(
        'https://api.github.com/repos/elastic/kibana/issues',
        {
          title: 'Bug: something broken',
          body: 'Steps to reproduce...',
          assignees: ['octocat'],
          labels: ['bug'],
        },
        { headers: { 'X-GitHub-Api-Version': '2022-11-28' } }
      );
      expect(result).toEqual(mockWriteResponse);
    });

    it('omits optional fields when not provided', async () => {
      await GithubConnector.actions.createIssue.handler(mockContext, {
        owner: 'elastic',
        repo: 'kibana',
        title: 'Minimal issue',
      });

      expect(mockPost).toHaveBeenCalledWith(
        'https://api.github.com/repos/elastic/kibana/issues',
        { title: 'Minimal issue' },
        expect.any(Object)
      );
    });
  });

  describe('addIssueComment action', () => {
    it('POSTs a comment to the correct endpoint', async () => {
      const result = await GithubConnector.actions.addIssueComment.handler(mockContext, {
        owner: 'elastic',
        repo: 'kibana',
        issueNumber: 123,
        body: 'This is a comment.',
      });

      expect(mockPost).toHaveBeenCalledWith(
        'https://api.github.com/repos/elastic/kibana/issues/123/comments',
        { body: 'This is a comment.' },
        { headers: { 'X-GitHub-Api-Version': '2022-11-28' } }
      );
      expect(result).toEqual(mockWriteResponse);
    });
  });

  describe('updateIssue action', () => {
    it('PATCHes the issue with provided fields', async () => {
      const result = await GithubConnector.actions.updateIssue.handler(mockContext, {
        owner: 'elastic',
        repo: 'kibana',
        issueNumber: 99,
        state: 'closed',
        title: 'Fixed title',
      });

      expect(mockPatch).toHaveBeenCalledWith(
        'https://api.github.com/repos/elastic/kibana/issues/99',
        { state: 'closed', title: 'Fixed title' },
        { headers: { 'X-GitHub-Api-Version': '2022-11-28' } }
      );
      expect(result).toEqual(mockWriteResponse);
    });

    it('rejects when no update fields are provided', () => {
      expect(() =>
        GithubConnector.actions.updateIssue.input.parse({
          owner: 'elastic',
          repo: 'kibana',
          issueNumber: 99,
        })
      ).toThrow();
    });
  });

  describe('createPullRequest action', () => {
    it('POSTs to the pulls endpoint with required fields', async () => {
      const result = await GithubConnector.actions.createPullRequest.handler(mockContext, {
        owner: 'elastic',
        repo: 'kibana',
        title: 'Add feature X',
        head: 'feature/x',
        base: 'main',
      });

      expect(mockPost).toHaveBeenCalledWith(
        'https://api.github.com/repos/elastic/kibana/pulls',
        { title: 'Add feature X', head: 'feature/x', base: 'main' },
        { headers: { 'X-GitHub-Api-Version': '2022-11-28' } }
      );
      expect(result).toEqual(mockWriteResponse);
    });

    it('includes optional fields when provided', async () => {
      await GithubConnector.actions.createPullRequest.handler(mockContext, {
        owner: 'elastic',
        repo: 'kibana',
        title: 'Draft PR',
        head: 'feature/draft',
        base: 'main',
        body: 'WIP description',
        draft: true,
        maintainerCanModify: true,
      });

      expect(mockPost).toHaveBeenCalledWith(
        'https://api.github.com/repos/elastic/kibana/pulls',
        {
          title: 'Draft PR',
          head: 'feature/draft',
          base: 'main',
          body: 'WIP description',
          draft: true,
          maintainer_can_modify: true,
        },
        expect.any(Object)
      );
    });
  });

  describe('mergePullRequest action', () => {
    it('PUTs to the merge endpoint with default merge method', async () => {
      const input = parse('mergePullRequest', {
        owner: 'elastic',
        repo: 'kibana',
        pullNumber: 42,
      });
      const result = await GithubConnector.actions.mergePullRequest.handler(mockContext, input);

      expect(mockPut).toHaveBeenCalledWith(
        'https://api.github.com/repos/elastic/kibana/pulls/42/merge',
        { merge_method: 'merge' },
        { headers: { 'X-GitHub-Api-Version': '2022-11-28' } }
      );
      expect(result).toEqual(mockWriteResponse);
    });

    it('includes commit title and message when provided', async () => {
      await GithubConnector.actions.mergePullRequest.handler(mockContext, {
        owner: 'elastic',
        repo: 'kibana',
        pullNumber: 42,
        commitTitle: 'Merge feature X',
        commitMessage: 'Adds feature X to the codebase',
        mergeMethod: 'squash',
      });

      expect(mockPut).toHaveBeenCalledWith(
        'https://api.github.com/repos/elastic/kibana/pulls/42/merge',
        {
          merge_method: 'squash',
          commit_title: 'Merge feature X',
          commit_message: 'Adds feature X to the codebase',
        },
        expect.any(Object)
      );
    });
  });

  describe('addLabels action', () => {
    it('POSTs labels to the correct endpoint', async () => {
      const result = await GithubConnector.actions.addLabels.handler(mockContext, {
        owner: 'elastic',
        repo: 'kibana',
        issueNumber: 10,
        labels: ['bug', 'v8.0'],
      });

      expect(mockPost).toHaveBeenCalledWith(
        'https://api.github.com/repos/elastic/kibana/issues/10/labels',
        { labels: ['bug', 'v8.0'] },
        { headers: { 'X-GitHub-Api-Version': '2022-11-28' } }
      );
      expect(result).toEqual(mockWriteResponse);
    });
  });

  describe('addAssignee action', () => {
    it('POSTs assignees to the correct endpoint', async () => {
      const result = await GithubConnector.actions.addAssignee.handler(mockContext, {
        owner: 'elastic',
        repo: 'kibana',
        issueNumber: 10,
        assignees: ['octocat', 'monalisa'],
      });

      expect(mockPost).toHaveBeenCalledWith(
        'https://api.github.com/repos/elastic/kibana/issues/10/assignees',
        { assignees: ['octocat', 'monalisa'] },
        { headers: { 'X-GitHub-Api-Version': '2022-11-28' } }
      );
      expect(result).toEqual(mockWriteResponse);
    });
  });

  describe('createBranch action', () => {
    it('POSTs to the git refs endpoint', async () => {
      const result = await GithubConnector.actions.createBranch.handler(mockContext, {
        owner: 'elastic',
        repo: 'kibana',
        ref: 'refs/heads/feature/new-branch',
        sha: 'abc123def456',
      });

      expect(mockPost).toHaveBeenCalledWith(
        'https://api.github.com/repos/elastic/kibana/git/refs',
        { ref: 'refs/heads/feature/new-branch', sha: 'abc123def456' },
        { headers: { 'X-GitHub-Api-Version': '2022-11-28' } }
      );
      expect(result).toEqual(mockWriteResponse);
    });
  });

  describe('createOrUpdateFile action', () => {
    it('PUTs to the contents endpoint with required fields', async () => {
      const result = await GithubConnector.actions.createOrUpdateFile.handler(mockContext, {
        owner: 'elastic',
        repo: 'kibana',
        path: 'src/README.md',
        message: 'Add README',
        content: 'SGVsbG8gV29ybGQ=',
      });

      expect(mockPut).toHaveBeenCalledWith(
        'https://api.github.com/repos/elastic/kibana/contents/src/README.md',
        { message: 'Add README', content: 'SGVsbG8gV29ybGQ=' },
        { headers: { 'X-GitHub-Api-Version': '2022-11-28' } }
      );
      expect(result).toEqual(mockWriteResponse);
    });

    it('includes sha and branch when updating an existing file', async () => {
      await GithubConnector.actions.createOrUpdateFile.handler(mockContext, {
        owner: 'elastic',
        repo: 'kibana',
        path: 'src/README.md',
        message: 'Update README',
        content: 'VXBkYXRlZA==',
        sha: 'existingblobsha',
        branch: 'feature/update-readme',
      });

      expect(mockPut).toHaveBeenCalledWith(
        'https://api.github.com/repos/elastic/kibana/contents/src/README.md',
        {
          message: 'Update README',
          content: 'VXBkYXRlZA==',
          sha: 'existingblobsha',
          branch: 'feature/update-readme',
        },
        expect.any(Object)
      );
    });

    it('rejects path traversal segments in path', () => {
      const base = { owner: 'elastic', repo: 'kibana', message: 'x', content: 'SGk=' };
      expect(() =>
        GithubConnector.actions.createOrUpdateFile.input.parse({
          ...base,
          path: '../../etc/passwd',
        })
      ).toThrow();
      expect(() =>
        GithubConnector.actions.createOrUpdateFile.input.parse({
          ...base,
          path: 'src/../../../secret',
        })
      ).toThrow();
      expect(() =>
        GithubConnector.actions.createOrUpdateFile.input.parse({ ...base, path: 'src/./README.md' })
      ).toThrow();
    });
  });

  describe('updatePullRequest action', () => {
    it('PATCHes the pull request with provided fields', async () => {
      const result = await GithubConnector.actions.updatePullRequest.handler(mockContext, {
        owner: 'elastic',
        repo: 'kibana',
        pullNumber: 55,
        title: 'Updated PR title',
        state: 'closed',
      });

      expect(mockPatch).toHaveBeenCalledWith(
        'https://api.github.com/repos/elastic/kibana/pulls/55',
        { title: 'Updated PR title', state: 'closed' },
        { headers: { 'X-GitHub-Api-Version': '2022-11-28' } }
      );
      expect(result).toEqual(mockWriteResponse);
    });

    it('rejects when no update fields are provided', () => {
      expect(() =>
        GithubConnector.actions.updatePullRequest.input.parse({
          owner: 'elastic',
          repo: 'kibana',
          pullNumber: 55,
        })
      ).toThrow();
    });
  });

  describe('requestReviewers action', () => {
    it('POSTs reviewer requests to the correct endpoint', async () => {
      const result = await GithubConnector.actions.requestReviewers.handler(mockContext, {
        owner: 'elastic',
        repo: 'kibana',
        pullNumber: 42,
        reviewers: ['octocat'],
        teamReviewers: ['core-team'],
      });

      expect(mockPost).toHaveBeenCalledWith(
        'https://api.github.com/repos/elastic/kibana/pulls/42/requested_reviewers',
        { reviewers: ['octocat'], team_reviewers: ['core-team'] },
        { headers: { 'X-GitHub-Api-Version': '2022-11-28' } }
      );
      expect(result).toEqual(mockWriteResponse);
    });

    it('rejects when neither reviewers nor teamReviewers are provided', () => {
      expect(() =>
        GithubConnector.actions.requestReviewers.input.parse({
          owner: 'elastic',
          repo: 'kibana',
          pullNumber: 42,
        })
      ).toThrow();
    });

    it('bounds users and teams together by the 100 requested reviewers allowed per pull request', () => {
      const request = (users: number, teams: number) =>
        GithubConnector.actions.requestReviewers.input.safeParse({
          owner: 'elastic',
          repo: 'kibana',
          pullNumber: 42,
          reviewers: Array.from({ length: users }, (_, i) => `user-${i}`),
          teamReviewers: Array.from({ length: teams }, (_, i) => `team-${i}`),
        }).success;
      expect(request(50, 50)).toBe(true);
      expect(request(60, 60)).toBe(false);
    });
  });

  describe('triggerWorkflow action', () => {
    it('POSTs a workflow dispatch event with ref', async () => {
      const result = await GithubConnector.actions.triggerWorkflow.handler(mockContext, {
        owner: 'elastic',
        repo: 'kibana',
        workflowId: 'ci.yml',
        ref: 'main',
      });

      expect(mockPost).toHaveBeenCalledWith(
        'https://api.github.com/repos/elastic/kibana/actions/workflows/ci.yml/dispatches',
        { ref: 'main' },
        { headers: { 'X-GitHub-Api-Version': '2022-11-28' } }
      );
      expect(result).toEqual({ ok: true });
    });

    it('includes inputs when provided', async () => {
      await GithubConnector.actions.triggerWorkflow.handler(mockContext, {
        owner: 'elastic',
        repo: 'kibana',
        workflowId: 'ci.yml',
        ref: 'main',
        inputs: { environment: 'staging', debug: 'true' },
      });

      expect(mockPost).toHaveBeenCalledWith(
        'https://api.github.com/repos/elastic/kibana/actions/workflows/ci.yml/dispatches',
        { ref: 'main', inputs: { environment: 'staging', debug: 'true' } },
        expect.any(Object)
      );
    });
  });
});
