/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ToolingLog } from '@kbn/tooling-log';
import { resolveTargetAuth } from './auth';
import type { CloudProjectsClient } from './cloud_projects';
import { destroySecretVersion } from './gcp_secrets';
import { cancelGeneve, invalidateGeneveApiKeys } from './geneve';
import type { RunManifest } from './manifest';
import { deleteMockLlm } from './mock_llm_service';

/** Teardown keeps going past a failed step, so one leftover does not strand the others. */
const attempt = async (
  log: ToolingLog,
  step: string,
  run: () => Promise<void>
): Promise<boolean> => {
  try {
    await run();
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log.warning(`${step} failed: ${message}`);
    return false;
  }
};

/**
 * Runs each teardown step not yet in `tornDown`, adding the ones that succeed, and returns the
 * descriptions of those that failed.
 */
export const tearDown = async ({
  manifest: { runId, load, project, llm },
  tornDown,
  getCloud,
  log,
}: {
  manifest: RunManifest;
  tornDown: Set<string>;
  getCloud: () => CloudProjectsClient;
  log: ToolingLog;
}): Promise<string[]> => {
  const failed: string[] = [];
  const step = async (id: string, description: string, run: () => Promise<void>) => {
    if (tornDown.has(id)) return;
    if (await attempt(log, description, run)) {
      tornDown.add(id);
    } else {
      failed.push(description);
    }
  };
  if (load) {
    const { obcRemote: remote, executionId, apiKeySecret } = load;
    if (executionId) {
      await step('geneve-execution', `Cancelling Geneve execution ${executionId}`, () =>
        cancelGeneve({ remote, executionId, log })
      );
    }
    await step('geneve-key-secret', 'Destroying the Geneve API key secret version', () =>
      destroySecretVersion(apiKeySecret)
    );
    // A project the runner created takes its keys with it when it is deleted.
    if (project.kind === 'existing') {
      await step('geneve-key', 'Invalidating the Geneve API key', async () => {
        const auth = await resolveTargetAuth({ project, getCloud, log });
        await invalidateGeneveApiKeys({ esUrl: project.esUrl, auth: auth.es, runId, log });
      });
    }
  }
  const { mockService } = llm;
  if (mockService) {
    await step('mock-service', `Deleting Cloud Run service ${mockService.name}`, () =>
      deleteMockLlm(mockService, log)
    );
    await step('mock-key-secret', 'Destroying the mock LLM API key', () =>
      destroySecretVersion(mockService.apiKeySecretVersion)
    );
  }
  if (project.kind === 'cloud') {
    await step('project', `Deleting project ${project.id}`, () => getCloud().delete(project.id));
  } else {
    log.info(`Leaving ${project.kibanaUrl} running, the runner did not create it`);
  }
  return failed;
};
