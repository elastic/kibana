/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { buildRpc, list, rpcRequest, text, type XmlElement } from './client';
import {
  CommitConfigInputSchema,
  RollbackConfigInputSchema,
  type CommitConfigInput,
  type RollbackConfigInput,
} from './types';

export const commitActions: ConnectorSpec['actions'] = {
  commitConfig: {
    // Not an agent tool: a commit publishes the WHOLE candidate of the device, including edits
    // staged by other sessions. Workflows and the API can still call it.
    isTool: false,
    scope: 'destroy',
    description:
      'Commit the candidate configuration of the device. This makes the WHOLE candidate the running configuration, INCLUDING edits staged by any other user or session, not only the edits made through this connector. The connector does not return the difference: executeRpc (get-configuration with compare rollback) shows it only for its allowed subtrees, and check validates the candidate without showing it. check validates the candidate without committing it. confirmed commits and lets the device roll the commit back unless this action is called again, without confirmed, before the deadline. Sends one request. Returns whether the device committed or passed the check, the new revision and any warnings from the device.',
    input: CommitConfigInputSchema,
    handler: async (ctx, input: CommitConfigInput) => {
      const reply = await rpcRequest(
        ctx,
        'commitConfig',
        buildRpc('commit-configuration', {
          ...(input.check ? { check: '' } : {}),
          ...(input.confirmed
            ? { confirmed: '', 'confirm-timeout': String(input.confirmTimeoutMinutes) }
            : {}),
          ...(input.comment === undefined ? {} : { log: input.comment }),
        })
      );
      const engines = list(reply.root['routing-engine']) as XmlElement[];
      return {
        committed: engines.some((engine) => 'commit-success' in engine),
        checkPassed: engines.some((engine) => 'commit-check-success' in engine),
        revision: text(
          (engines[0]?.['commit-revision-information'] as XmlElement | undefined)?.[
            'new-db-revision'
          ]
        ),
        warnings: reply.warnings,
      };
    },
  },

  rollbackConfig: {
    // Not an agent tool: index 0 discards every uncommitted edit on the device, including edits
    // staged by other users.
    isTool: false,
    scope: 'destroy',
    description:
      'Load an earlier configuration into the candidate configuration. Index 0 loads the running configuration, which discards every uncommitted edit on the device, including edits staged by other users. An index from 1 to 49 loads that earlier committed configuration. This action never commits: run commitConfig afterwards to put a loaded configuration in force. Sends one request. Returns the index and any warnings from the device.',
    input: RollbackConfigInputSchema,
    handler: async (ctx, input: RollbackConfigInput) => {
      const reply = await rpcRequest(
        ctx,
        'rollbackConfig',
        buildRpc('rollback-config', { index: String(input.rollbackIndex) })
      );
      return { rollbackIndex: input.rollbackIndex, warnings: reply.warnings };
    },
  },
};
