/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EMPTY } from 'rxjs';
import { useObservable } from '@kbn/use-observable';
import { WORKFLOWS_EXECUTION_TREE_ENABLED_SETTING_ID } from '@kbn/workflows/common/constants';
import { useKibana } from './use_kibana';

/**
 * Returns whether the execution tree is enabled, reading the global (not per-space)
 * `workflowsManagement:executionTree:enabled` uiSetting.
 */
export function useExecutionTreeEnabled(): boolean {
  const {
    services: { settings },
  } = useKibana();
  const client = settings?.globalClient;

  const observable =
    client?.get$<boolean>(WORKFLOWS_EXECUTION_TREE_ENABLED_SETTING_ID, false) ?? EMPTY;
  const defaultValue =
    client?.get<boolean>(WORKFLOWS_EXECUTION_TREE_ENABLED_SETTING_ID, false) ?? false;

  return useObservable(observable, defaultValue) === true;
}
