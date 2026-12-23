/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createFlagError } from '@kbn/dev-cli-errors';
import type { Command } from '@kbn/dev-cli-runner';
import { FAULT_KINDS, isFaultKind } from '../../lib/faults/faults';
import type { CliContext } from '../context';
import { runFault } from '../tasks/fault';

export const faultCommand: Command<CliContext> = {
  name: 'fault',
  usage: `fault <${FAULT_KINDS.join('|')}>`,
  description: `
    Break, or repair, one part of the deployment while traffic flows, so you can see what the
    map shows or record the state. Run it from a second terminal.

      revoke-destination-keys  The destinations' API keys stop working, so every write is
                               rejected with 401. Limit it with --destination.
      stop-collector           The unit collector stops, so its heartbeat stops and the unit
                               shows as down after a few minutes. The controller stops too,
                               because it would start the collector again. While it is
                               stopped, nothing you publish is deployed.
      restore                  Start the controller and the collector if they are stopped,
                               then clear the unit and publish it again with new keys.
                               Republishing alone keeps the dead keys. It has Kibana
                               validate the unit first, and changes nothing if that fails.
  `,
  flags: {
    string: ['destination'],
    help: `
  --destination          a destination id for revoke-destination-keys. Repeat for several.
                         Default: every local Elasticsearch destination of the unit.`,
  },
  run: async ({ environment, flagsReader }) => {
    const [kind] = flagsReader.getPositionals();
    if (kind === undefined || !isFaultKind(kind)) {
      throw createFlagError(`Pass one of: ${FAULT_KINDS.join(', ')}.`);
    }

    await runFault(environment, kind, {
      destinations: flagsReader.arrayOfStrings('destination') ?? [],
    });
  },
};
