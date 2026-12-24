/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import type { AiIndexDreamingConfig } from '../../common/dreaming';

export interface MemorySmokeScenario {
  runId: string;
  codename: string;
  projectName: string;
  fact: string;
  sessionId: string;
  /** Asks for the codename without containing it. */
  recallQuery: string;
  aiIndexId: string;
  /** Created bare, so it keeps the built-in AI index template. */
  backingIndex: string;
  dreamingConfig: (connectorId: string) => AiIndexDreamingConfig;
  containsFact: (text: string) => boolean;
}

/** Builds the unique remember, dream and recall scenario that both smoke test modes run. */
export const createMemorySmokeScenario = (
  runId: string = randomUUID().slice(0, 8)
): MemorySmokeScenario => {
  const codename = `AURORA-${runId.toUpperCase()}`;
  const projectName = `memory-smoke-${runId}`;
  const aiIndexId = `memory-smoke-${runId}`;

  return {
    runId,
    codename,
    projectName,
    fact: `The codename of project ${projectName} is ${codename}.`,
    sessionId: `memory-smoke-session-${runId}`,
    recallQuery: `What is the codename of project ${projectName}?`,
    aiIndexId,
    backingIndex: `ai-index-idx-${aiIndexId}`,
    dreamingConfig: (connectorId) => ({
      enabled: true,
      connector_id: connectorId,
      instructions: 'Record each project fact exactly as stated.',
      facts: [{ type: 'project', description: 'A fact about a project, such as its codename.' }],
    }),
    containsFact: (text) => text.toLowerCase().includes(codename.toLowerCase()),
  };
};
