/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ToolingLog } from '@kbn/tooling-log';
import type { DevSettings } from '../config/settings';
import { resolveTargetId } from '../config/target_id';
import { ElasticsearchDevClient } from './clients/elasticsearch_client';
import { KibanaDevClient } from './clients/kibana_client';
import { Kubectl } from './kubernetes/kubectl';
import type { PlatformContext } from './platform';
import { StateStore } from './state/state_store';

/** Everything a command works with: the resolved settings and a client for each service. */
export interface DevEnvironment {
  readonly settings: DevSettings;
  readonly log: ToolingLog;
  readonly state: StateStore;
  readonly kubectl: Kubectl;
  readonly kibana: KibanaDevClient;
  readonly elasticsearch: ElasticsearchDevClient;
}

export const createDevEnvironment = (settings: DevSettings, log: ToolingLog): DevEnvironment => ({
  settings,
  log,
  state: new StateStore(settings.stateDir),
  kubectl: new Kubectl(settings.kubeContext),
  kibana: new KibanaDevClient(settings.kibana),
  elasticsearch: new ElasticsearchDevClient(settings.elasticsearch),
});

/**
 * Adds the project id to the environment. It fails when the distributor has never been
 * started, because the id is read from the client certificate its Tilt setup issues.
 */
export const getPlatformContext = ({
  settings,
  log,
  state,
  kubectl,
}: DevEnvironment): PlatformContext => ({
  settings,
  log,
  state,
  kubectl,
  targetId: resolveTargetId(settings),
});
