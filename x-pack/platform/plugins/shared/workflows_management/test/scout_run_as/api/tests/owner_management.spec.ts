/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/api';
import { apiTest, privateAccess, publicAccess, workflowPath, workflowYaml } from '../fixtures';

apiTest.describe('Workflow Owner management', { tag: '@local-stateful-classic' }, () => {
  apiTest(
    'defaults Owner to private and hides it from another editor',
    async ({ apiClient, workflows, creator, editor }) => {
      const { id } = await workflows.create({ yaml: workflowYaml('owner') });
      const workflow = await workflows.read(id);
      expect(workflow).toMatchObject({
        enabled: true,
        owner_id: creator.uid,
        run_as_owner: { username: creator.username },
        access_control: { access_mode: 'private', entries: [] },
        run_as_permissions: { owner: { allowed: true }, initiator: { allowed: false } },
      });
      const path = `${workflowPath}/${workflow.id}`;
      expect(await apiClient.get(path, { headers: editor.headers })).toHaveStatusCode(404);
    }
  );

  apiTest(
    'neither the creator nor an administrator can transfer the run owner on update',
    async ({ workflows, creator, editor, requestAuth, apiClient }) => {
      const source = await workflows.create({
        yaml: workflowYaml('owner'),
        access_control: publicAccess,
      });
      const { apiKeyHeader } = await requestAuth.getApiKey('admin');
      const admin = {
        username: 'admin',
        headers: { ...apiKeyHeader, 'kbn-xsrf': 'scout', 'elastic-api-version': '2023-10-31' },
      };
      for (const { headers, username } of [creator, admin]) {
        const description = `Edited by ${username}`;
        const response = await apiClient.put(`${workflowPath}/${source.id}`, {
          headers,
          body: {
            description,
            run_as_owner: {
              username: editor.username,
              profile_uid: editor.uid,
            },
          },
        });
        // The update schema strips unknown fields, so check the saved owner, not just the status.
        expect(response).toHaveStatusCode(200);
        expect(await workflows.read(source.id)).toMatchObject({
          description,
          owner_id: creator.uid,
          run_as_owner: { username: creator.username },
        });
      }
    }
  );

  for (const role of ['viewer', 'executor', 'editor'] as const) {
    apiTest(
      `shares and removes a private ${role} grant without changing YAML`,
      async ({ apiClient, workflows, creator, editor }) => {
        const { id, yaml, version, lastUpdatedAt } = await workflows.create({
          yaml: workflowYaml('owner'),
        });
        const access = privateAccess(editor, role);
        const shared = await workflows.update(id, {
          access_control: access,
          version,
          if_last_updated_at: lastUpdatedAt,
        });
        expect(shared).toMatchObject({
          access_control: access,
          yaml,
          version,
          owner_id: creator.uid,
          run_as_owner: { username: creator.username },
        });
        const editorView = await workflows.read(id, editor);
        expect(editorView).toMatchObject({
          permissions: {
            read: true,
            edit: role === 'editor',
            execute: role !== 'viewer',
            manage: false,
          },
          createdBy: creator.username,
        });
        expect(editorView.run_as_owner).toBeUndefined();
        const publish = await apiClient.put(`internal/workflows/${id}/access_control`, {
          headers: editor.headers,
          body: publicAccess,
        });
        expect(publish).toHaveStatusCode(403);
        const unshared = await workflows.update(id, {
          access_control: { access_mode: 'private', entries: [] },
          version,
          if_last_updated_at: shared.lastUpdatedAt,
        });
        expect(unshared).toMatchObject({
          yaml,
          version,
          owner_id: creator.uid,
        });
        expect(
          await apiClient.get(`${workflowPath}/${id}`, {
            headers: editor.headers,
          })
        ).toHaveStatusCode(404);
      }
    );
  }

  apiTest(
    'rejects a stale combined edit without publishing a private workflow',
    async ({ workflows, apiClient, editor, creator }) => {
      const access = privateAccess(editor, 'editor');
      const original = await workflows.create({
        yaml: workflowYaml('owner'),
        access_control: access,
      });
      const current = await workflows.update(original.id, { description: 'Second tab' }, editor);
      const stale = await apiClient.put(`${workflowPath}/${original.id}`, {
        headers: creator.headers,
        body: {
          description: 'First tab',
          access_control: publicAccess,
          version: original.version,
          if_last_updated_at: original.lastUpdatedAt,
        },
      });
      expect(stale).toHaveStatusCode(409);
      expect(await workflows.read(original.id)).toMatchObject({
        description: 'Second tab',
        version: current.version,
        access_control: access,
        yaml: current.yaml,
      });
    }
  );

  apiTest(
    'an editor cannot remove Owner on a shared workflow',
    async ({ workflows, apiClient, editor }) => {
      const { id, version, yaml } = await workflows.create({
        yaml: workflowYaml('owner'),
        access_control: privateAccess(editor, 'editor'),
      });
      const save = await apiClient.put(`${workflowPath}/${id}`, {
        headers: editor.headers,
        body: { yaml: workflowYaml(), version },
      });
      expect(save).toHaveStatusCode(403);
      expect(await workflows.read(id)).toMatchObject({ yaml, version });
    }
  );

  apiTest(
    'omitting run_as on API creation leaves legacy YAML and visibility alone',
    async ({ apiClient, workflows, editor }) => {
      const yaml = workflowYaml();
      const { id } = await workflows.create({ yaml });
      const saved = await workflows.read(id);
      expect(saved).toMatchObject({ yaml, access_control: publicAccess });
      expect(saved.definition?.settings?.run_as).toBeUndefined();
      const shared = await apiClient.get(`${workflowPath}/${id}`, { headers: editor.headers });
      expect(shared).toHaveStatusCode(200);
      expect(shared.body.yaml).toBe(yaml);
    }
  );
});
