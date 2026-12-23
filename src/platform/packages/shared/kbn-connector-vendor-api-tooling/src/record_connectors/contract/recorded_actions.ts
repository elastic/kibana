/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z } from '@kbn/zod/v4';
import type { ActionDefinition, ConnectorSpec } from '@kbn/connector-specs';
import { TEST_CONNECTOR_SUB_ACTION } from '@kbn/connector-specs';

/**
 * The connector's actions plus, when its test is enabled, the test as the `_test` action the
 * actions plugin routes it to, so its requests are recorded and checked like an action's.
 */
export const recordedActionsOf = ({
  actions,
  test,
}: Pick<ConnectorSpec, 'actions' | 'test'>): Readonly<Record<string, ActionDefinition>> =>
  test.enabled
    ? {
        ...actions,
        [TEST_CONNECTOR_SUB_ACTION]: {
          scope: test.scope ?? 'read',
          input: z.object({}),
          handler: (ctx) => test.handler(ctx),
        },
      }
    : actions;

/** Whether an action name of a recording is the connector's test rather than one of its actions. */
export const isTestAction = (action: string): boolean => action === TEST_CONNECTOR_SUB_ACTION;
