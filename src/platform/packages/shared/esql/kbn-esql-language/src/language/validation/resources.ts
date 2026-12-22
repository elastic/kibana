/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import type { ESQLCallbacks } from '@kbn/esql-types';
import type { ESQLAstAllCommands, ESQLCommand, ESQLSource } from '@elastic/esql/types';
import { isSource, Walker } from '@elastic/esql';
import { getSourceNamesToCheck } from '../../commands/definitions/utils/validation';
import {
  findNamedSubqueryForSource,
  type NamedSubquery,
} from '../../commands/definitions/utils/named_subqueries';
import { supportsRegularJoinTarget } from '../../commands/registry/join/utils';
import { INDEX_PATTERN_COMMANDS } from '../../constants';
import type { ESQLPolicy } from '../../commands/registry/types';
import { getPolicyHelper, getSourcesHelper } from '../shared/resources_helpers';

function createMapFromList<T extends { name: string }>(arr: T[]): Map<string, T> {
  const arrMap = new Map<string, T>();
  for (const item of arr) {
    arrMap.set(item.name, item);
  }
  return arrMap;
}

export async function retrievePolicies(
  commands: ESQLAstAllCommands[],
  callbacks?: ESQLCallbacks
): Promise<Map<string, ESQLPolicy>> {
  const enrichCommands = Walker.matchAll(commands, {
    type: 'command',
    name: 'enrich',
  }) as ESQLCommand[];
  if (!callbacks || !enrichCommands.length) {
    return new Map();
  }

  const policies = await getPolicyHelper(callbacks).getPolicies();
  return createMapFromList(policies);
}

const getCommandSources = ({ args }: ESQLCommand): ESQLSource[] =>
  args.filter((arg): arg is ESQLSource => !Array.isArray(arg) && isSource(arg));

export async function retrieveSources(
  commands: ESQLAstAllCommands[],
  callbacks?: ESQLCallbacks,
  namedSubqueries: readonly NamedSubquery[] = []
): Promise<Set<string>> {
  const sourceCommands = Walker.findAll(
    commands,
    (node) =>
      node.type === 'command' &&
      (INDEX_PATTERN_COMMANDS.includes(node.name) || supportsRegularJoinTarget(node))
  ) as ESQLCommand[];
  const targets = sourceCommands
    .flatMap(getCommandSources)
    .filter((source) => !findNamedSubqueryForSource(source, namedSubqueries));
  if (!callbacks || !targets.length) {
    return new Set();
  }

  const { getSourcesByName } = callbacks;
  if (!getSourcesByName) {
    const sources = await getSourcesHelper(callbacks)();
    return new Set(sources.map(({ name }) => name));
  }

  const names = [...new Set(getSourceNamesToCheck(targets))];
  const sources = names.length ? await getSourcesByName(names) : [];
  return new Set(sources.map(({ name }) => name));
}
