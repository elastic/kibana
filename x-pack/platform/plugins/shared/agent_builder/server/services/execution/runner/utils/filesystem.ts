/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ExperimentalFeatures, ExternalWorkspaceFs } from '@kbn/agent-builder-server';
import type { FilesystemService } from '../../filesystem';
import type { BashService } from '../../run_agent/bash';
import { WorkspaceClient, createWorkspaceStorage } from '../../../workspaces';
import type { RunnerManager } from '../runner';

/**
 * Build the agent's filesystem services for a single agent run:
 *  - `FilesystemService` — always created; owns the unified `IFileSystem`.
 *  - `BashService` — created only when `experimentalFeatures.bash` is on.
 */
export const createFilesystemServices = async ({
  manager,
  experimentalFeatures,
  workspaceId,
  persistWorkspace,
  spaceId,
  externalWorkspaceFs,
}: {
  manager: RunnerManager;
  experimentalFeatures: ExperimentalFeatures;
  workspaceId?: string;
  persistWorkspace: boolean;
  spaceId: string;
  externalWorkspaceFs?: ExternalWorkspaceFs;
}): Promise<{
  filesystemService: FilesystemService;
  bashService?: BashService;
}> => {
  const { elasticsearch, request, logger, resultStore, skillsStore } = manager.deps;

  // The filesystem barrel imports just-bash; load it only for an agent run.
  const { FilesystemService, WorkspaceVolume } = await import('../../filesystem');

  if (externalWorkspaceFs) {
    // External workspace agents (e.g. Nightshift sandbox) own `/workspace` outside Agent Builder:
    // skip creating/loading the ES WorkspaceVolume and skip VFS bash entirely.
    const filesystemService = new FilesystemService({
      externalWorkspaceFs,
      toolResultsSource: resultStore,
      skillsSource: skillsStore,
    });
    await filesystemService.init();
    return { filesystemService };
  }

  const workspaceStorage = createWorkspaceStorage({
    logger,
    esClient: elasticsearch.client.asScoped(request).asInternalUser,
  });
  const workspaceClient = new WorkspaceClient({ storage: workspaceStorage, space: spaceId });
  const workspaceVolume = new WorkspaceVolume({
    workspaceClient,
    initialWorkspaceId: workspaceId,
    persist: persistWorkspace,
  });

  const filesystemService = new FilesystemService({
    workspaceVolume,
    toolResultsSource: resultStore,
    skillsSource: skillsStore,
  });
  await filesystemService.init();

  if (!experimentalFeatures.bash) {
    return { filesystemService };
  }

  const { BashService } = await import('../../run_agent/bash');
  const bashService = new BashService({
    filesystemService,
    workspaceVolume,
    abortSignal: manager.deps.abortSignal,
  });

  return { filesystemService, bashService };
};
