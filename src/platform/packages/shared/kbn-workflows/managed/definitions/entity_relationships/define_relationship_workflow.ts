/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { RelationshipWorkflowConfig } from './generator/types';
import type { IBoundWorkflowValues } from '../../define_bound_workflow';
import { renderRunAs } from '../../render_bound_yaml';
import type { ManagedWorkflowDefinition } from '../../types';
import { readManagedWorkflowYaml } from '../read_managed_workflow_yaml';

/**
 * Defines the workflow of one relationship maintainer and integration. Its YAML is the file the
 * generator wrote from the config, next to this one.
 */
export const defineRelationshipWorkflow = <TId extends string>(
  id: TId,
  { key }: RelationshipWorkflowConfig
) =>
  ({
    billable: false,
    id,
    management: {
      enablement: 'restorable',
      lifecycle: 'dynamic',
      versionStrategy: 'auto',
    },
    pluginId: 'entityStore',
    version: 1,
    visibility: {
      solutions: ['security'],
    },
    yamlTemplate: ({ serviceAccountId }: IBoundWorkflowValues): string =>
      renderRunAs(readManagedWorkflowYaml(__dirname, `${key}.yaml`), serviceAccountId),
  }) as const satisfies ManagedWorkflowDefinition<IBoundWorkflowValues>;
