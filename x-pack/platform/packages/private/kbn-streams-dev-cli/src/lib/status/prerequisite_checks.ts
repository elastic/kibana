/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Fs from 'fs';
import Path from 'path';
import type { DevEnvironment } from '../environment';
import type { CheckResult } from '../platform';
import { isInstalled } from '../shell/exec';

/** Tools the CLI runs itself, and tools needed to start the backend services. */
const REQUIRED_TOOLS = ['kubectl', 'helm', 'git', 'docker', 'kind', 'tilt'] as const;

const checkTools = async (): Promise<CheckResult> => {
  const installed = await Promise.all(REQUIRED_TOOLS.map((tool) => isInstalled(tool)));
  const missing = REQUIRED_TOOLS.filter((_, index) => !installed[index]);
  const label = `Command line tools: ${REQUIRED_TOOLS.join(', ')}`;
  return missing.length === 0
    ? { state: 'ok', label }
    : {
        state: 'missing',
        label,
        detail: `not found: ${missing.join(', ')}`,
        fix: `brew install ${missing.join(' ')}`,
      };
};

const checkRepo = (name: string, path: string, flag: string): CheckResult => {
  const label = `${name} checkout`;
  return Fs.existsSync(Path.join(path, '.git'))
    ? { state: 'ok', label, detail: path }
    : {
        state: 'missing',
        label,
        detail: `nothing at ${path}`,
        fix: `clone elastic/${name} there, or pass --${flag}`,
      };
};

/** What must be on the machine before anything can run. */
export const checkPrerequisites = async ({
  settings,
  kubectl,
}: DevEnvironment): Promise<CheckResult[]> => {
  const { repos, kubeContext } = settings;
  const clusterLabel = 'Kubernetes cluster';
  const cluster: CheckResult = (await kubectl.isReachable())
    ? { state: 'ok', label: clusterLabel, detail: `kubectl context ${kubeContext}` }
    : {
        state: 'missing',
        label: clusterLabel,
        detail: `context ${kubeContext} does not answer`,
        fix: `cd ${repos.controller} && make kind (and check that Docker is running)`,
      };

  return [
    await checkTools(),
    checkRepo('streams-controller', repos.controller, 'controller-repo'),
    checkRepo('streams-config-distributor', repos.distributor, 'distributor-repo'),
    checkRepo('hosted-otel-collector', repos.collector, 'collector-repo'),
    cluster,
  ];
};
