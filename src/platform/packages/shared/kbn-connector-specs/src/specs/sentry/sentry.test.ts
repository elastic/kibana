/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { getConnectorSpec } from '../../..';
import { Sentry } from './sentry';
import { SentryBulkUpdateIssuesInputSchema } from './types';

describe('Sentry', () => {
  const mockClient = {
    get: jest.fn(),
    post: jest.fn(),
    put: jest.fn(),
    delete: jest.fn(),
  };

  const mockContext = {
    client: mockClient,
    config: { organizationSlug: 'my-org' },
    log: { debug: jest.fn(), error: jest.fn() },
  } as unknown as ActionContext;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(Sentry).toBeDefined();
  });

  it('should be discoverable via getConnectorSpec (all_specs wiring)', () => {
    const spec = getConnectorSpec('.sentry');
    expect(spec).toBe(Sentry);
    expect(spec?.actions.listIssues).toBeDefined();
    expect(spec?.actions.listIssues.isTool).toBe(true);
  });

  it('should have correct metadata', () => {
    expect(Sentry.metadata.id).toBe('.sentry');
    expect(Sentry.metadata.displayName).toBe('Sentry');
    expect(Sentry.metadata.minimumLicense).toBe('enterprise');
    expect(Sentry.metadata.supportedFeatureIds).toContain('workflows');
  });

  it('should support bearer auth', () => {
    const types = (Sentry.auth?.types as Array<string | { type: string }>).map((t) =>
      typeof t === 'string' ? t : t.type
    );
    expect(types).toContain('bearer');
  });

  describe('listIssues action', () => {
    it('should default to is:unresolved and org-scoped URL when no project given', async () => {
      mockClient.get.mockResolvedValue({ data: [{ id: '1', status: 'unresolved' }] });

      const result = await Sentry.actions.listIssues.handler(mockContext, {});

      expect(mockClient.get).toHaveBeenCalledWith(
        'https://sentry.io/api/0/organizations/my-org/issues/',
        { params: { query: 'is:unresolved' } }
      );
      expect(result).toEqual({
        issues: [expect.objectContaining({ id: '1', status: 'unresolved' })],
      });
    });

    it('should scope to a project when provided', async () => {
      mockClient.get.mockResolvedValue({ data: [] });

      await Sentry.actions.listIssues.handler(mockContext, {
        project: 'backend',
        environment: 'prod',
      });

      expect(mockClient.get).toHaveBeenCalledWith(
        'https://sentry.io/api/0/projects/my-org/backend/issues/',
        { params: { query: 'is:unresolved', environment: 'prod' } }
      );
    });

    it('should throw a formatted error on failure', async () => {
      mockClient.get.mockRejectedValue({
        response: { status: 401, data: { detail: 'Invalid token' } },
      });

      await expect(Sentry.actions.listIssues.handler(mockContext, {})).rejects.toThrow(
        'Sentry listIssues failed (status 401): Invalid token'
      );
    });
  });

  describe('getIssue action', () => {
    it('should fetch a single issue by id', async () => {
      mockClient.get.mockResolvedValue({ data: { id: '123', title: 'TypeError' } });

      const result = await Sentry.actions.getIssue.handler(mockContext, { issueId: '123' });

      expect(mockClient.get).toHaveBeenCalledWith(
        'https://sentry.io/api/0/organizations/my-org/issues/123/'
      );
      expect(result).toEqual(
        expect.objectContaining({ found: true, id: '123', title: 'TypeError' })
      );
    });

    it('should return found: false when Sentry has no such issue', async () => {
      mockClient.get.mockRejectedValue({
        response: { status: 404, data: { detail: 'Not found' } },
      });

      await expect(
        Sentry.actions.getIssue.handler(mockContext, { issueId: '999' })
      ).resolves.toEqual({ found: false, issueId: '999' });
    });

    it('should throw for other error statuses', async () => {
      mockClient.get.mockRejectedValue({
        response: { status: 401, data: { detail: 'Invalid token' } },
        message: 'Request failed',
      });

      await expect(
        Sentry.actions.getIssue.handler(mockContext, { issueId: '123' })
      ).rejects.toThrow('Sentry getIssue failed (status 401): Invalid token');
    });

    it('should URL-encode an issue ID containing reserved characters', async () => {
      mockClient.get.mockResolvedValue({ data: { id: 'a/b#c', title: 'TypeError' } });

      await Sentry.actions.getIssue.handler(mockContext, { issueId: 'a/b#c' });

      expect(mockClient.get).toHaveBeenCalledWith(
        'https://sentry.io/api/0/organizations/my-org/issues/a%2Fb%23c/'
      );
    });
  });

  describe('resolveIssue action', () => {
    it('should resolve immediately by default', async () => {
      mockClient.put.mockResolvedValue({ data: { id: '123', status: 'resolved' } });

      await Sentry.actions.resolveIssue.handler(mockContext, { issueId: '123' });

      expect(mockClient.put).toHaveBeenCalledWith(
        'https://sentry.io/api/0/organizations/my-org/issues/123/',
        {
          status: 'resolved',
        }
      );
    });

    it('should resolve in next release when requested', async () => {
      mockClient.put.mockResolvedValue({ data: { id: '123', status: 'resolvedInNextRelease' } });

      await Sentry.actions.resolveIssue.handler(mockContext, {
        issueId: '123',
        inNextRelease: true,
      });

      expect(mockClient.put).toHaveBeenCalledWith(
        'https://sentry.io/api/0/organizations/my-org/issues/123/',
        {
          status: 'resolvedInNextRelease',
        }
      );
    });
  });

  describe('ignoreIssue action', () => {
    it('should ignore indefinitely by default', async () => {
      mockClient.put.mockResolvedValue({ data: { id: '123', status: 'ignored' } });

      await Sentry.actions.ignoreIssue.handler(mockContext, { issueId: '123' });

      expect(mockClient.put).toHaveBeenCalledWith(
        'https://sentry.io/api/0/organizations/my-org/issues/123/',
        {
          status: 'ignored',
        }
      );
    });

    it('should pass ignoreDuration when provided', async () => {
      mockClient.put.mockResolvedValue({ data: { id: '123', status: 'ignored' } });

      await Sentry.actions.ignoreIssue.handler(mockContext, { issueId: '123', ignoreDuration: 60 });

      expect(mockClient.put).toHaveBeenCalledWith(
        'https://sentry.io/api/0/organizations/my-org/issues/123/',
        {
          status: 'ignored',
          statusDetails: { ignoreDuration: 60 },
        }
      );
    });
  });

  describe('unresolveIssue action', () => {
    it('should move the issue back to unresolved', async () => {
      mockClient.put.mockResolvedValue({ data: { id: '123', status: 'unresolved' } });

      await Sentry.actions.unresolveIssue.handler(mockContext, { issueId: '123' });

      expect(mockClient.put).toHaveBeenCalledWith(
        'https://sentry.io/api/0/organizations/my-org/issues/123/',
        {
          status: 'unresolved',
        }
      );
    });
  });

  describe('assignIssue action', () => {
    it('should assign to a user', async () => {
      mockClient.put.mockResolvedValue({ data: { id: '123', assignedTo: { email: 'a@b.com' } } });

      await Sentry.actions.assignIssue.handler(mockContext, {
        issueId: '123',
        assignedTo: 'a@b.com',
      });

      expect(mockClient.put).toHaveBeenCalledWith(
        'https://sentry.io/api/0/organizations/my-org/issues/123/',
        {
          assignedTo: 'a@b.com',
        }
      );
    });

    it('should assign to a team', async () => {
      mockClient.put.mockResolvedValue({ data: { id: '123' } });

      await Sentry.actions.assignIssue.handler(mockContext, {
        issueId: '123',
        assignedTo: 'team:backend-team',
      });

      expect(mockClient.put).toHaveBeenCalledWith(
        'https://sentry.io/api/0/organizations/my-org/issues/123/',
        {
          assignedTo: 'team:backend-team',
        }
      );
    });
  });

  describe('listIssueEvents action', () => {
    it('should list events for an issue', async () => {
      mockClient.get.mockResolvedValue({ data: [{ id: 'e1' }, { id: 'e2' }] });

      const result = await Sentry.actions.listIssueEvents.handler(mockContext, { issueId: '123' });

      expect(mockClient.get).toHaveBeenCalledWith(
        'https://sentry.io/api/0/organizations/my-org/issues/123/events/',
        {
          params: {},
        }
      );
      expect(result).toEqual({ events: [{ id: 'e1' }, { id: 'e2' }] });
    });

    it('should pass cursor and full', async () => {
      mockClient.get.mockResolvedValue({ data: [] });

      await Sentry.actions.listIssueEvents.handler(mockContext, {
        issueId: '123',
        cursor: 'abc',
        full: true,
      });

      expect(mockClient.get).toHaveBeenCalledWith(
        'https://sentry.io/api/0/organizations/my-org/issues/123/events/',
        {
          params: { cursor: 'abc', full: true },
        }
      );
    });
  });

  describe('getEvent action', () => {
    it('should fetch a single event by project and event id', async () => {
      mockClient.get.mockResolvedValue({ data: { id: 'e1', tags: [] } });

      const result = await Sentry.actions.getEvent.handler(mockContext, {
        project: 'backend',
        eventId: 'e1',
      });

      expect(mockClient.get).toHaveBeenCalledWith(
        'https://sentry.io/api/0/projects/my-org/backend/events/e1/'
      );
      expect(result).toEqual({ id: 'e1', tags: [] });
    });

    it('should URL-encode a project slug and event ID containing reserved characters', async () => {
      mockClient.get.mockResolvedValue({ data: { id: 'e/1', tags: [] } });

      await Sentry.actions.getEvent.handler(mockContext, {
        project: 'back end',
        eventId: 'e/1',
      });

      expect(mockClient.get).toHaveBeenCalledWith(
        'https://sentry.io/api/0/projects/my-org/back%20end/events/e%2F1/'
      );
    });
  });

  describe('bulkUpdateIssues action', () => {
    it('should reject input with neither status nor assignedTo', () => {
      const result = SentryBulkUpdateIssuesInputSchema.safeParse({
        project: 'backend',
        issueIds: ['1'],
      });

      expect(result.success).toBe(false);
    });

    it('should accept input with only status or only assignedTo', () => {
      expect(
        SentryBulkUpdateIssuesInputSchema.safeParse({
          project: 'backend',
          issueIds: ['1'],
          status: 'resolved',
        }).success
      ).toBe(true);
      expect(
        SentryBulkUpdateIssuesInputSchema.safeParse({
          project: 'backend',
          issueIds: ['1'],
          assignedTo: 'user@example.com',
        }).success
      ).toBe(true);
    });

    it('should update status for multiple issue ids', async () => {
      mockClient.put.mockResolvedValue({ data: { status: 'resolved' } });

      await Sentry.actions.bulkUpdateIssues.handler(mockContext, {
        project: 'backend',
        issueIds: ['1', '2', '3'],
        status: 'resolved',
      });

      expect(mockClient.put).toHaveBeenCalledWith(
        'https://sentry.io/api/0/projects/my-org/backend/issues/',
        { status: 'resolved' },
        { params: { id: ['1', '2', '3'] }, paramsSerializer: { indexes: null } }
      );
    });

    it('should update assignee when provided', async () => {
      mockClient.put.mockResolvedValue({ data: {} });

      await Sentry.actions.bulkUpdateIssues.handler(mockContext, {
        project: 'backend',
        issueIds: ['1'],
        assignedTo: 'me',
      });

      expect(mockClient.put).toHaveBeenCalledWith(
        'https://sentry.io/api/0/projects/my-org/backend/issues/',
        { assignedTo: 'me' },
        { params: { id: ['1'] }, paramsSerializer: { indexes: null } }
      );
    });
  });

  describe('deleteIssue action', () => {
    it('should delete an issue', async () => {
      mockClient.delete.mockResolvedValue({ data: {} });

      const result = await Sentry.actions.deleteIssue.handler(mockContext, { issueId: '123' });

      expect(mockClient.delete).toHaveBeenCalledWith(
        'https://sentry.io/api/0/organizations/my-org/issues/123/'
      );
      expect(result).toEqual({ deleted: true, issueId: '123' });
    });

    it('should not be exposed as a tool', () => {
      expect(Sentry.actions.deleteIssue.isTool).toBe(false);
    });
  });

  describe('listProjects action', () => {
    it('should list projects for the organization', async () => {
      mockClient.get.mockResolvedValue({
        data: [{ id: '1', slug: 'backend', name: 'Backend', platform: 'node' }],
      });

      const result = await Sentry.actions.listProjects.handler(mockContext, {});

      expect(mockClient.get).toHaveBeenCalledWith(
        'https://sentry.io/api/0/organizations/my-org/projects/',
        { params: {} }
      );
      expect(result).toEqual({
        projects: [
          { id: '1', slug: 'backend', name: 'Backend', platform: 'node', status: undefined },
        ],
      });
    });

    it('should URL-encode an organization slug containing reserved characters', async () => {
      const contextWithReservedSlug = {
        ...mockContext,
        config: { organizationSlug: 'my org/co' },
      } as unknown as ActionContext;
      mockClient.get.mockResolvedValue({ data: [] });

      await Sentry.actions.listProjects.handler(contextWithReservedSlug, {});

      expect(mockClient.get).toHaveBeenCalledWith(
        'https://sentry.io/api/0/organizations/my%20org%2Fco/projects/',
        { params: {} }
      );
    });
  });

  describe('listAlerts action', () => {
    it('should list the alerts of a project', async () => {
      mockClient.get.mockResolvedValue({ data: [{ id: '1', name: 'New issues' }] });

      const result = await Sentry.actions.listAlerts.handler(mockContext, {
        project: 'backend',
        cursor: '0:100:0',
      });

      expect(mockClient.get).toHaveBeenCalledWith(
        'https://sentry.io/api/0/organizations/my-org/workflows/',
        { params: { project: 'backend', cursor: '0:100:0' } }
      );
      expect(result).toEqual({ alerts: [{ id: '1', name: 'New issues' }] });
    });
  });

  describe('createAlert action', () => {
    const emailIssueOwners = {
      type: 'email' as const,
      config: { targetType: 'issue_owners' },
      data: { fallthroughType: 'ActiveMembers' },
    };
    const parse = (input: Record<string, unknown>) =>
      Sentry.actions.createAlert.input.parse({
        name: 'New issues',
        triggers: ['first_seen_event'],
        actions: [emailIssueOwners],
        ...input,
      });

    it("should alert on a project's issue stream monitor", async () => {
      mockClient.get.mockResolvedValue({ data: [{ id: '5', type: 'issue_stream' }] });
      mockClient.post.mockResolvedValue({ data: { id: '1' } });

      const result = await Sentry.actions.createAlert.handler(
        mockContext,
        parse({ project: 'backend' })
      );

      expect(mockClient.get).toHaveBeenCalledWith(
        'https://sentry.io/api/0/organizations/my-org/detectors/',
        { params: { project: 'backend', query: 'type:issue_stream' } }
      );
      expect(mockClient.post).toHaveBeenCalledWith(
        'https://sentry.io/api/0/organizations/my-org/workflows/',
        {
          name: 'New issues',
          enabled: true,
          detectorIds: [5],
          config: { frequency: 30 },
          triggers: {
            logicType: 'any-short',
            conditions: [{ type: 'first_seen_event', comparison: true, conditionResult: true }],
          },
          actionFilters: [{ logicType: 'all', conditions: [], actions: [emailIssueOwners] }],
        }
      );
      expect(result).toEqual({ id: '1' });
    });

    it('should alert on the given monitors, with filters and an environment', async () => {
      mockClient.post.mockResolvedValue({ data: { id: '1' } });

      await Sentry.actions.createAlert.handler(
        mockContext,
        parse({
          monitorIds: ['7', '8'],
          filterMatch: 'any',
          filters: [{ type: 'issue_priority_greater_or_equal', comparison: 75 }],
          frequency: 60,
          environment: 'production',
        })
      );

      expect(mockClient.get).not.toHaveBeenCalled();
      expect(mockClient.post).toHaveBeenCalledWith(
        'https://sentry.io/api/0/organizations/my-org/workflows/',
        expect.objectContaining({
          detectorIds: [7, 8],
          config: { frequency: 60 },
          environment: 'production',
          actionFilters: [
            {
              logicType: 'any',
              conditions: [
                { type: 'issue_priority_greater_or_equal', comparison: 75, conditionResult: true },
              ],
              actions: [emailIssueOwners],
            },
          ],
        })
      );
    });

    it('should throw when the project has no issue stream monitor', async () => {
      mockClient.get.mockResolvedValue({ data: [] });

      await expect(
        Sentry.actions.createAlert.handler(mockContext, parse({ project: 'backend' }))
      ).rejects.toThrow('Sentry project backend has no issue stream monitor');
      expect(mockClient.post).not.toHaveBeenCalled();
    });

    it('should take either a project or monitor IDs', () => {
      expect(() => parse({})).toThrow('Give either project or monitorIds');
      expect(() => parse({ project: 'backend', monitorIds: ['7'] })).toThrow(
        'Give either project or monitorIds'
      );
    });
  });

  describe('updateAlert action', () => {
    const current = {
      id: '1',
      name: 'New issues',
      enabled: true,
      detectorIds: ['5'],
      config: { frequency: 30 },
      environment: 'production',
      owner: 'team:2',
      triggers: {
        id: '10',
        logicType: 'any-short',
        conditions: [
          { id: '11', type: 'first_seen_event', comparison: true, conditionResult: true },
        ],
      },
      actionFilters: [
        {
          id: '20',
          logicType: 'all',
          conditions: [
            {
              id: '21',
              type: 'issue_priority_greater_or_equal',
              comparison: 75,
              conditionResult: true,
            },
          ],
          actions: [{ id: '30', type: 'email', config: { targetType: 'issue_owners' }, data: {} }],
        },
      ],
    };

    it('should keep every field the caller leaves out, with integer IDs', async () => {
      mockClient.get.mockResolvedValue({ data: current });
      mockClient.put.mockResolvedValue({ data: { id: '1' } });

      await Sentry.actions.updateAlert.handler(mockContext, { alertId: '1', name: 'Renamed' });

      expect(mockClient.get).toHaveBeenCalledWith(
        'https://sentry.io/api/0/organizations/my-org/workflows/1/'
      );
      expect(mockClient.put).toHaveBeenCalledWith(
        'https://sentry.io/api/0/organizations/my-org/workflows/1/',
        {
          name: 'Renamed',
          enabled: true,
          detectorIds: [5],
          config: { frequency: 30 },
          environment: 'production',
          owner: 'team:2',
          triggers: {
            id: 10,
            logicType: 'any-short',
            conditions: [
              { id: 11, type: 'first_seen_event', comparison: true, conditionResult: true },
            ],
          },
          actionFilters: [
            {
              id: 20,
              logicType: 'all',
              conditions: [
                {
                  id: 21,
                  type: 'issue_priority_greater_or_equal',
                  comparison: 75,
                  conditionResult: true,
                },
              ],
              actions: [
                { id: '30', type: 'email', config: { targetType: 'issue_owners' }, data: {} },
              ],
            },
          ],
        }
      );
    });

    it('should replace the triggers, frequency and filters, keeping the actions', async () => {
      mockClient.get.mockResolvedValue({ data: current });
      mockClient.put.mockResolvedValue({ data: { id: '1' } });

      await Sentry.actions.updateAlert.handler(mockContext, {
        alertId: '1',
        triggers: ['regression_event'],
        frequency: 60,
        filters: [],
        environment: null,
      });

      expect(mockClient.put).toHaveBeenCalledWith(
        'https://sentry.io/api/0/organizations/my-org/workflows/1/',
        expect.objectContaining({
          config: { frequency: 60 },
          environment: null,
          triggers: {
            logicType: 'any-short',
            conditions: [{ type: 'regression_event', comparison: true, conditionResult: true }],
          },
          actionFilters: [
            {
              logicType: 'all',
              conditions: [],
              actions: [
                { id: '30', type: 'email', config: { targetType: 'issue_owners' }, data: {} },
              ],
            },
          ],
        })
      );
    });

    it('should refuse to merge filters into an alert with several action groups', async () => {
      mockClient.get.mockResolvedValue({
        data: { ...current, actionFilters: [current.actionFilters[0], current.actionFilters[0]] },
      });

      await expect(
        Sentry.actions.updateAlert.handler(mockContext, { alertId: '1', filters: [] })
      ).rejects.toThrow('The alert has 2 groups of actions');
      expect(mockClient.put).not.toHaveBeenCalled();
    });

    it('should refuse to replace the actions of an alert with several action groups without filters', async () => {
      mockClient.get.mockResolvedValue({
        data: { ...current, actionFilters: [current.actionFilters[0], current.actionFilters[0]] },
      });

      await expect(
        Sentry.actions.updateAlert.handler(mockContext, {
          alertId: '1',
          actions: [{ type: 'email', config: { targetType: 'issue_owners' } }],
        })
      ).rejects.toThrow('The alert has 2 groups of actions');
      expect(mockClient.put).not.toHaveBeenCalled();
    });

    it('should pass back action IDs and data unchanged', async () => {
      const actions = [{ id: '30', type: 'webhook', config: {}, data: { id: '00123' } }];
      mockClient.get.mockResolvedValue({
        data: { ...current, actionFilters: [{ ...current.actionFilters[0], actions }] },
      });
      mockClient.put.mockResolvedValue({ data: { id: '1' } });

      await Sentry.actions.updateAlert.handler(mockContext, { alertId: '1', name: 'Renamed' });

      expect(mockClient.put).toHaveBeenCalledWith(
        'https://sentry.io/api/0/organizations/my-org/workflows/1/',
        expect.objectContaining({ actionFilters: [expect.objectContaining({ id: 20, actions })] })
      );
    });

    it('should update an alert without triggers or action groups', async () => {
      mockClient.get.mockResolvedValue({
        data: { ...current, triggers: null, actionFilters: null },
      });
      mockClient.put.mockResolvedValue({ data: { id: '1' } });

      await Sentry.actions.updateAlert.handler(mockContext, { alertId: '1', name: 'Renamed' });

      const [, body] = mockClient.put.mock.calls[0];
      expect(body).toMatchObject({ name: 'Renamed', actionFilters: [] });
      expect(body).not.toHaveProperty('triggers');
    });

    it('should report a missing alert with its status', async () => {
      mockClient.get.mockRejectedValue({
        response: { status: 404, data: { detail: 'Not found' } },
      });

      await expect(
        Sentry.actions.updateAlert.handler(mockContext, { alertId: '9', name: 'Renamed' })
      ).rejects.toThrow('Sentry updateAlert failed (status 404): Not found');
    });
  });

  describe('test handler', () => {
    it('should succeed when projects can be listed', async () => {
      mockClient.get.mockResolvedValue({ data: [{ id: '1' }, { id: '2' }] });

      const result = await Sentry.test.handler(mockContext);

      expect(result.message).toContain('my-org');
      expect(result.message).toContain('2');
    });

    it('should throw a formatted error on failure', async () => {
      mockClient.get.mockRejectedValue({
        response: { status: 403, data: { detail: 'Forbidden' } },
      });

      if (!Sentry.test) throw new Error('Test handler not defined');
      await expect(Sentry.test.handler(mockContext)).rejects.toThrow(
        'Sentry test failed (status 403): Forbidden'
      );
    });
  });
});
