/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import {
  answerMessage,
  buildXml,
  describeAnswer,
  deviceWarnings,
  hasElement,
  junosText,
  responseOf,
  rpcRequest,
  toArray,
  type RpcAnswer,
} from './client';
import { getConfigurationBody } from './junos_config';
import {
  CommitConfigInputSchema,
  RollbackConfigInputSchema,
  type CommitConfigInput,
  type RollbackConfigInput,
} from './types';

/** The text of a configuration comparison, which the device wraps in a configuration-output element. */
const configurationOutput = (answer: RpcAnswer): string => {
  if (answer.format === 'text') return String(answer.body);
  if (answer.body === null || typeof answer.body !== 'object') return '';
  const [information] = toArray(
    (answer.body as Record<string, unknown>)['configuration-information']
  );
  return junosText(information?.['configuration-output']) ?? '';
};

/**
 * What each routing engine reported. The device answers a refused commit with HTTP 200, so success
 * is read from the engine's own `commit-success` or `commit-check-success` element and never from
 * the status code. A warning element can sit beside a success and is not a failure.
 */
const routingEngines = (answer: RpcAnswer) => {
  if (answer.body === null || typeof answer.body !== 'object') return [];
  const [results] = toArray((answer.body as Record<string, unknown>)['commit-results']);
  return toArray(results?.['routing-engine']).map((engine) => ({
    name: junosText(engine.name),
    committed: 'commit-success' in engine,
    checked: 'commit-check-success' in engine,
    revision: junosText(toArray(engine['commit-revision-information'])[0]?.['new-db-revision']),
  }));
};

/**
 * The configuration a connector action stages under. Everything else in the candidate was put
 * there by another session, and the device does not record who staged what.
 */
const CONNECTOR_HIERARCHIES = [/^security address-book \S/, /^security policies from-zone \S/];

export interface ForeignRemovals {
  /** Removed or suspended lines that sit outside the connector's own hierarchies. */
  lines: number;
  /** Where they sit: the configuration path and the element the line names, never its value. */
  places: string[];
}

/**
 * The removals in a `show | compare` difference that this connector cannot have staged. A removal
 * line starts with `-` and a suspended block with `!`; the path is the `[edit ...]` header plus the
 * blocks the line sits in, which the device nests when a difference touches several places.
 */
export const foreignRemovals = (diff: string): ForeignRemovals => {
  const places: string[] = [];
  let lines = 0;
  let header: string[] = [];
  let nested: string[] = [];
  for (const raw of diff.split('\n')) {
    const line = raw.replace(/\r$/, '');
    const edit = /^\[edit ?(.*)\]\s*$/.exec(line);
    if (edit !== null) {
      header = edit[1].trim() === '' ? [] : edit[1].trim().split(/\s+/);
      nested = [];
      continue;
    }
    const opened = /^\s{2,}(\S.*?)\s*\{\s*$/.exec(line);
    if (opened !== null) {
      nested.push(opened[1]);
      continue;
    }
    if (/^\s*\}\s*$/.test(line)) {
      nested.pop();
      continue;
    }
    if (!/^[-!]/.test(line)) continue;
    const path = [...header, ...nested].join(' ');
    if (CONNECTOR_HIERARCHIES.some((hierarchy) => hierarchy.test(path))) continue;
    lines += 1;
    // The element the line names, never the value behind it: a removed line can carry a secret.
    const [element = ''] = line
      .replace(/^[-!]\s*/, '')
      .trim()
      .split(/\s+/);
    const place = [path, element].join(' ').trim().slice(0, 120);
    if (!places.includes(place)) places.push(place);
  }
  return { lines, places };
};

const rollbackBody = (index: number): string =>
  buildXml({
    name: 'rollback-config',
    children: [{ name: 'index', text: String(index) }],
  });

/** Discards the candidate the failed commit left behind. Returns false when that too was refused. */
const discardCandidate = async (ctx: ActionContext, action: string): Promise<boolean> => {
  try {
    const answer = await rpcRequest(ctx, { action, body: rollbackBody(0) });
    // rpcRequest only rejects errors the device names. An unconfirmed rollback still resolves, so
    // without this the caller would be told the candidate was discarded when it may still be staged.
    if (!hasElement(answer.body, 'load-success')) {
      ctx.log.warn(
        `Juniper SRX ${action}: the device did not confirm the rollback that should have discarded the candidate.`
      );
      return false;
    }
    return true;
  } catch {
    ctx.log.warn(
      `Juniper SRX ${action} could not discard the candidate it loaded after the commit failed.`
    );
    return false;
  }
};

export const commitActions: ConnectorSpec['actions'] = {
  commitConfig: {
    // Not an agent tool: a commit publishes the WHOLE candidate of the device, including edits
    // staged by other sessions, and the framework enforces no per-call confirmation for
    // scope: 'destroy'. Workflows and the API can still call it.
    isTool: false,
    scope: 'destroy',
    description:
      'Commit the candidate configuration of the device. This makes the WHOLE candidate configuration the running configuration, INCLUDING edits staged by any other user or session, not only the edits made through this connector. The device does not record who staged a candidate edit, so no check inside the connector can separate them. Two safety measures are available: a check-only run that validates the candidate without committing it, and a confirmed commit that the device rolls back automatically unless this action is called again, without confirmed and without a timeout, before the deadline. The connector first reads the difference between the candidate and the running configuration and returns it as preCommitDiff, so the caller can see exactly what went live, then sends the commit. That difference is also a safety interlock: when the candidate removes or suspends configuration outside the address book and the security policies this connector edits, the commit is REFUSED and the error names the places, because such a removal was staged by another session. Set allowForeignChanges to commit it anyway, after reading the difference with check.',
    input: CommitConfigInputSchema,
    handler: async (ctx, input: CommitConfigInput) => {
      const action = 'commitConfig';
      // One extra read, immediately before the commit: it is the only way a caller can see what
      // the commit is about to publish, including configuration staged by anybody else.
      const preCommitDiff = configurationOutput(
        await rpcRequest(ctx, {
          action,
          body: getConfigurationBody({ compare: 'rollback', rollbackIndex: 0, format: 'text' }),
        })
      );

      // The interlock: the candidate is shared, so a removal the connector never stages was put
      // there by another session, and committing it would publish that removal device-wide.
      const foreign = foreignRemovals(preCommitDiff);
      if (!input.check && !input.allowForeignChanges && foreign.lines > 0) {
        throw new Error(
          `Juniper SRX ${action}: the candidate configuration removes or suspends ${foreign.lines} line(s) outside the address book and the security policies this connector edits, under ${foreign.places
            .slice(0, 3)
            .map((place) => `[edit ${place}]`)
            .join(', ')}${
            foreign.places.length > 3 ? ` and ${foreign.places.length - 3} more place(s)` : ''
          }. The commit was refused because that configuration was staged by another session and this commit would publish it on the whole device. Read the difference with this action and check true, or discard the candidate with rollbackConfig at index 0, and run this action again with allowForeignChanges true only when the removal is meant to go live.`
        );
      }

      const answer = await rpcRequest(ctx, {
        action,
        body: buildXml({
          name: 'commit-configuration',
          children: [
            ...(input.check ? [{ name: 'check' }] : []),
            ...(input.confirmed
              ? [
                  { name: 'confirmed' },
                  { name: 'confirm-timeout', text: String(input.confirmTimeoutMinutes) },
                ]
              : []),
            ...(input.comment === undefined ? [] : [{ name: 'log', text: input.comment }]),
          ],
        }),
      });

      const engines = routingEngines(answer);
      // Every staging action fails when the device does not confirm it, and a commit that reported
      // success with committed false would let a workflow step pass with nothing live.
      const confirmed = input.check
        ? engines.some((engine) => engine.checked)
        : engines.some((engine) => engine.committed);
      if (!confirmed) {
        throw new Error(
          `Juniper SRX ${action}: the device did not confirm the ${
            input.check ? 'check' : 'commit'
          } (no ${
            input.check ? 'commit-check-success' : 'commit-success'
          } in its answer), so nothing is reported as committed. The device answered: ${describeAnswer(
            answer
          )}. The candidate configuration is unchanged by this action; read it with commitConfig check true.`
        );
      }
      return {
        committed: engines.some((engine) => engine.committed),
        checkOnly: input.check,
        checkPassed: engines.some((engine) => engine.checked),
        confirmed: input.confirmed,
        confirmTimeoutMinutes: input.confirmed ? input.confirmTimeoutMinutes : undefined,
        revision: engines.map((engine) => engine.revision).find((value) => value !== undefined),
        routingEngines: engines,
        warnings: deviceWarnings(answer),
        message: answerMessage(answer),
        preCommitDiff,
      };
    },
  },

  rollbackConfig: {
    // Not an agent tool: the effect covers the whole device, including edits staged by other users.
    isTool: false,
    scope: 'destroy',
    description:
      'Roll the device configuration back. Index 0 replaces the candidate configuration with the running configuration, which discards every uncommitted edit on the device, including edits staged by other users, and does NOT commit. An index from 1 to 49 loads that earlier committed configuration and then commits it, in two sequential requests, which reverts every change made since that commit, by anyone. The commit is sent only when the device confirms the load; an unconfirmed load fails the action and commits nothing. When the commit fails after the load succeeded, the connector sends one rollback at index 0 and reports both outcomes.',
    input: RollbackConfigInputSchema,
    handler: async (ctx, input: RollbackConfigInput) => {
      const action = 'rollbackConfig';
      const loadAnswer = await rpcRequest(ctx, {
        action,
        body: rollbackBody(input.rollbackIndex),
      });

      // The device answers a rollback with `<rollback-config-results><load-success/>`, so the load
      // is reported from that element rather than from the HTTP status.
      const loaded = hasElement(loadAnswer.body, 'load-success');
      if (input.rollbackIndex === 0) {
        // Index 0 discards the candidate. An unconfirmed load means the staged edits may still be
        // there, so reporting loaded false and succeeding would hide that from the caller.
        if (!loaded) {
          throw new Error(
            `Juniper SRX ${action}: the device did not confirm the rollback at index 0 (no load-success in its answer), so the candidate configuration may still hold the staged edits. The device answered: ${describeAnswer(
              loadAnswer
            )}. Read the candidate difference with commitConfig check true before you run the action again.`
          );
        }
        return {
          rollbackIndex: 0,
          loaded,
          committed: false,
          warnings: deviceWarnings(loadAnswer),
          message: answerMessage(loadAnswer),
        };
      }

      // A nonzero index commits the whole device, so the load must be confirmed first. Without this
      // an unconfirmed load would commit whatever the shared candidate already holds instead of the
      // configuration that was asked for. The answer only tells us the load was not confirmed, not
      // what the candidate now holds, so the error says the state is unknown rather than claiming
      // the candidate is untouched.
      if (!loaded) {
        throw new Error(
          `Juniper SRX ${action}: the device did not confirm that it loaded configuration ${input.rollbackIndex} (no load-success in its answer), so nothing was committed. The device answered: ${describeAnswer(
            loadAnswer
          )}. Whether any part of that configuration reached the candidate is unknown: read the candidate difference with commitConfig check true, or discard it with rollbackConfig at index 0, before you run the action again.`
        );
      }

      try {
        const commitAnswer = await rpcRequest(ctx, {
          action,
          body: buildXml({ name: 'commit-configuration' }),
        });
        const engines = routingEngines(commitAnswer);
        return {
          rollbackIndex: input.rollbackIndex,
          loaded,
          committed: engines.some((engine) => engine.committed),
          revision: engines.map((engine) => engine.revision).find((value) => value !== undefined),
          warnings: deviceWarnings(commitAnswer),
          message: answerMessage(commitAnswer),
        };
      } catch (commitError) {
        const discarded = await discardCandidate(ctx, action);
        // The status of a failed commit request stays readable on the error the caller receives.
        throw Object.assign(
          new Error(
            `Juniper SRX ${action}: configuration ${input.rollbackIndex} was loaded into the candidate but the commit was refused. The connector then ${
              discarded
                ? 'discarded that candidate with a rollback at index 0'
                : 'could not discard that candidate, so it is still staged on the device'
            }. Device answer: ${String((commitError as Error).message)}`,
            { cause: commitError }
          ),
          responseOf(commitError)
        );
      }
    },
  },
};
