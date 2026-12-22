/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import type {
  ESQLAstJoinCommand,
  ESQLAstAllCommands,
  ESQLProperNode,
  ESQLSource,
  ESQLIdentifier,
  ESQLAst,
  ESQLSingleAstItem,
} from '@elastic/esql/types';
import {
  isBinaryExpression,
  isColumn,
  isIdentifier,
  isParametrized,
  isSource,
  isSubQuery,
} from '@elastic/esql';
import type { ICommandCallbacks, ICommandContext } from '../types';
import { errors } from '../../definitions/utils/errors';
import {
  findNamedSubqueryForSource,
  isNamedSubqueryDeclaredBefore,
} from '../../definitions/utils/named_subqueries';
import { validateCommandArguments } from '../../definitions/utils/validation';
import { COORDINATOR_LOOKUP_JOIN_PREFIX } from '../../definitions/constants';
import { getColumnExists } from '../../definitions/utils/columns';
import { getExpressionType, UNRESOLVED_TYPES } from '../../definitions/utils/expressions';
import { validateSources } from '../../definitions/utils/validation/sources';
import { areJoinKeyTypesCompatible, getOnOption, supportsRegularJoinTarget } from './utils';
import type { ESQLMessage } from '../../definitions/types';

export const validate = (
  command: ESQLAstAllCommands,
  ast: ESQLAst,
  context?: ICommandContext,
  callbacks?: ICommandCallbacks
): ESQLMessage[] => {
  if (supportsRegularJoinTarget(command)) {
    return validateRegularJoin(command, context);
  }

  const messages: ESQLMessage[] = [];
  const { commandType, args } = command as ESQLAstJoinCommand;
  const joinSources = context?.joinSources || [];

  if (!['left', 'right', 'lookup'].includes(commandType)) {
    return [errors.unexpected(command.location, 'JOIN command type')];
  }

  const target = args[0] as ESQLProperNode;
  let index: ESQLSource;
  let alias: ESQLIdentifier | undefined;

  if (isBinaryExpression(target)) {
    if (target.name === 'as') {
      alias = target.args[1] as ESQLIdentifier;
      index = target.args[0] as ESQLSource;

      if (!isSource(index) || !isIdentifier(alias)) {
        return [errors.unexpected(target.location)];
      }
    } else {
      return [errors.unexpected(target.location)];
    }
  } else if (isSource(target)) {
    index = target as ESQLSource;
  } else {
    return [errors.unexpected(target.location)];
  }

  if (commandType === 'lookup') {
    const namedSubquery = findNamedSubqueryForSource(index, context?.namedSubqueries ?? []);
    if (namedSubquery) {
      // The LET validator reports self and forward references.
      return isNamedSubqueryDeclaredBefore(namedSubquery, index)
        ? [errors.subqueryNotSupportedInLookupJoin(index)]
        : [];
    }
  }

  const isCoordinatorTarget = index.prefix?.valueUnquoted === COORDINATOR_LOOKUP_JOIN_PREFIX;

  // Coordinator targets are resolved by ES on the coordinating cluster.
  if (!isCoordinatorTarget) {
    let isIndexFound = false;
    for (const { name, aliases } of joinSources) {
      if (index.name === name) {
        isIndexFound = true;
        break;
      }

      if (aliases) {
        for (const aliasName of aliases) {
          if (index.name === aliasName) {
            isIndexFound = true;
            break;
          }
        }
      }
    }

    if (!isIndexFound) {
      const error = errors.invalidJoinIndex(index);
      messages.push(error);

      return messages;
    }
  }

  // Validate JOIN ON expressions
  const onOption = getOnOption(command as ESQLAstJoinCommand);

  if (onOption) {
    messages.push(...validateOnExpressions(command as ESQLAstJoinCommand));
  }

  messages.push(...validateCommandArguments(command, ast, context, callbacks));

  return messages;
};

const validateOnExpressions = (joinCommand: ESQLAstJoinCommand): ESQLMessage[] => {
  const messages: ESQLMessage[] = [];
  const onOption = getOnOption(joinCommand)!;
  const expressions = onOption.args as ESQLSingleAstItem[];

  // Find complete binary expressions
  const binaryExpressions = expressions.filter(
    (expr) => isBinaryExpression(expr) && !expr.incomplete
  );

  // Binary expressions cannot be mixed with comma-separated fields
  if (binaryExpressions.length > 0 && expressions.length > 1) {
    messages.push(errors.joinOnSingleExpression(onOption.location));
  }

  return messages;
};

function validateRegularJoin(
  command: ESQLAstJoinCommand,
  context?: ICommandContext
): ESQLMessage[] {
  const messages: ESQLMessage[] = [];
  const target = command.args[0];
  if (
    isSource(target) &&
    context?.sources &&
    !findNamedSubqueryForSource(target, context.namedSubqueries ?? [])
  ) {
    messages.push(...validateSources([target], context, { useGenericDataSourceError: true }));
  } else if (!isSource(target) && !isSubQuery(target)) {
    return [];
  }
  const on = getOnOption(command);
  if (!on || command.incomplete || on.incomplete) {
    return messages;
  }

  const invalidSource = messages.length > 0;
  const seen = new Set<string>();
  for (const key of on.args) {
    if (Array.isArray(key) || key.incomplete) continue;
    if (!isColumn(key)) {
      messages.push(errors.byId('joinOnFieldsOnly', key.location, {}));
      continue;
    }
    if (isParametrized(key)) continue;
    if (seen.has(key.name)) {
      messages.push(errors.byId('duplicateJoinKey', key.location, { name: key.name }));
      continue;
    }
    seen.add(key.name);
    if (invalidSource || !context?.joinRightColumns?.size || !context.columns.size) continue;
    const right = { columns: context.joinRightColumns };
    const existsOnLeft = getColumnExists(key, context);
    const existsOnRight = getColumnExists(key, right);
    if (!existsOnLeft) {
      messages.push(errors.byId('joinKeyMissing', key.location, { name: key.name, side: 'left' }));
    }
    if (!existsOnRight) {
      messages.push(errors.byId('joinKeyMissing', key.location, { name: key.name, side: 'right' }));
    }
    if (!existsOnLeft || !existsOnRight) continue;
    const leftType = getExpressionType(key, context.columns);
    const rightType = getExpressionType(key, right.columns);
    if (UNRESOLVED_TYPES.has(leftType) || UNRESOLVED_TYPES.has(rightType)) continue;
    if (!areJoinKeyTypesCompatible(leftType, rightType)) {
      messages.push(
        errors.byId('joinKeyTypeMismatch', key.location, {
          name: key.name,
          left: leftType,
          right: rightType,
        })
      );
    }
  }
  return messages;
}
