/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'node:crypto';
import type { ApiClientFixture } from '@kbn/scout';
import { apiTest as base } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import type {
  CreateWorkflowCommand,
  UpdateWorkflowCommand,
  WorkflowDetailDto,
} from '@kbn/workflows';

export const workflowPath = 'api/workflows/workflow';
export const publicAccess = { access_mode: 'public' as const, entries: [] };
export const privateAccess = (user: Actor, role: 'editor' | 'executor' | 'viewer') => ({
  access_mode: 'private' as const,
  entries: [{ type: 'user' as const, id: user.uid, role }],
});

export const workflowYaml = (mode?: 'owner'): string => `name: Scout run as ${mode ?? 'legacy'}
enabled: true
${mode ? 'settings:\n  run_as: owner\n' : ''}triggers:
  - type: manual
steps:
  - name: hello
    type: console
    with:
      message: Hello
`;

interface Actor {
  headers: Record<string, string>;
  uid: string;
  username: string;
}

const workflowRole = {
  elasticsearch: { cluster: [] },
  kibana: [
    {
      base: [],
      feature: { workflowsManagement: ['all'] },
      spaces: ['default'],
    },
  ],
};

// Use separate sessions for profile-based grants. Scout's scoped API keys share the admin profile.
const getUser = async (
  apiClient: ApiClientFixture,
  cookieHeader: Record<string, string>
): Promise<Actor> => {
  const headers = {
    ...cookieHeader,
    'kbn-xsrf': 'scout',
    'x-elastic-internal-origin': 'kibana',
    'elastic-api-version': '2023-10-31',
  };
  const profile = await apiClient.get('internal/security/user_profile', {
    headers,
  });
  expect(profile).toHaveStatusCode(200);
  const { uid, user } = profile.body;
  return { headers, uid, username: user.username };
};

const readWorkflow = async (
  apiClient: ApiClientFixture,
  id: string,
  user: Actor
): Promise<WorkflowDetailDto> => {
  const response = await apiClient.get(`${workflowPath}/${id}`, {
    headers: user.headers,
  });
  expect(response).toHaveStatusCode(200);
  return response.body;
};

const makeWorkflows = (apiClient: ApiClientFixture, creator: Actor) => {
  const created = new Set<string>();
  const create = async (body: CreateWorkflowCommand): Promise<WorkflowDetailDto> => {
    const response = await apiClient.post(workflowPath, {
      headers: creator.headers,
      body: { id: `scout-run-as-${randomUUID()}`, ...body },
    });
    expect(response, response.body.message).toHaveStatusCode(200);
    created.add(response.body.id);
    expect(response.body.valid, JSON.stringify(response.body.validationErrors)).toBe(true);
    return response.body;
  };

  const read = (id: string, user = creator) => readWorkflow(apiClient, id, user);

  const update = async (id: string, body: UpdateWorkflowCommand, user = creator) => {
    const response = await apiClient.put(`${workflowPath}/${id}`, {
      headers: user.headers,
      body,
    });
    expect(response, response.body.message).toHaveStatusCode(200);
    return read(id, user);
  };

  const cleanup = async () => {
    for (const id of created) {
      const removed = await apiClient.delete(
        `${workflowPath}/${id}?force=true&acknowledgeAclLoss=true`,
        {
          headers: creator.headers,
        }
      );
      expect(removed).toHaveStatusCode(200);
    }
  };
  return { create, read, update, cleanup };
};

export const apiTest = base.extend<
  { workflows: ReturnType<typeof makeWorkflows> },
  { creator: Actor; editor: Actor }
>({
  creator: [
    async ({ apiClient, samlAuth }, use) => {
      const session = await samlAuth.asInteractiveUser('editor');
      await use(await getUser(apiClient, session.cookieHeader));
    },
    { scope: 'worker' },
  ],
  editor: [
    async ({ apiClient, samlAuth, creator }, use) => {
      const session = await samlAuth.asInteractiveUser(workflowRole);
      const editor = await getUser(apiClient, session.cookieHeader);
      expect(editor.username).not.toBe(creator.username);
      expect(editor.uid).not.toBe(creator.uid);
      await use(editor);
    },
    { scope: 'worker' },
  ],
  workflows: async ({ apiClient, creator }, use) => {
    const workflows = makeWorkflows(apiClient, creator);
    try {
      await use(workflows);
    } finally {
      await workflows.cleanup();
    }
  },
});
