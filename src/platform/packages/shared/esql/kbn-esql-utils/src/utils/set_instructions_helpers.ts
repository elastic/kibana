/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import {
  EsqlQuery,
  isIdentifier,
  isFunctionExpression,
  isLiteral,
  LeafPrinter,
} from '@elastic/esql';
import { SettingNames } from '@kbn/esql-language';

/**
 * Extracts the project routing value from an ES|QL query string.
 *
 * @param queryString - The ES|QL query string to parse
 * @returns The project routing value if found, undefined otherwise
 *
 * @example
 * getProjectRoutingFromEsqlQuery('SET project_routing = "_alias:*"; FROM my_index')
 * // Returns: '_alias:*'
 *
 * getProjectRoutingFromEsqlQuery('FROM my_index')
 * // Returns: undefined
 */
export function getProjectRoutingFromEsqlQuery(queryString: string): string | undefined {
  try {
    const parsedQuery = EsqlQuery.fromSrc(queryString);
    const headerInstructions = parsedQuery.ast.header ?? [];

    for (const instruction of headerInstructions) {
      const instructionFunction = instruction.args.find(isFunctionExpression);
      if (!instructionFunction) continue;

      const identifierArg = instructionFunction.args.find(isIdentifier);
      if (identifierArg?.name !== SettingNames.PROJECT_ROUTING) continue;

      const valueArg = instructionFunction.args[1];
      if (!valueArg || Array.isArray(valueArg)) continue;

      if (isLiteral(valueArg)) {
        // For string literals, extract the unquoted value
        if (valueArg.literalType === 'keyword') {
          return valueArg.valueUnquoted;
        }
        // For other literal types, use the printer to get proper string representation
        return LeafPrinter.literal(valueArg);
      }
    }
  } catch (error) {
    // Silently handle parsing errors
  }
  return undefined;
}

const isProjectRoutingInstruction = (
  instruction: NonNullable<EsqlQuery['ast']['header']>[number]
): boolean =>
  instruction.args.find(isFunctionExpression)?.args.find(isIdentifier)?.name.toLowerCase() ===
  SettingNames.PROJECT_ROUTING;

/**
 * Whether the query sets `project_routing` in any letter case, including a setting
 * {@link getProjectRoutingFromEsqlQuery} cannot read, such as `SET Project_Routing`.
 */
export function hasProjectRoutingInstruction(queryString: string): boolean {
  try {
    return (EsqlQuery.fromSrc(queryString).ast.header ?? []).some(isProjectRoutingInstruction);
  } catch {
    return false;
  }
}

/**
 * Returns the query with its `SET project_routing` instructions (in any letter case) replaced by
 * one with the given value, or removed when the value is undefined. The rest of the text is kept
 * as written, and a query that already has exactly this routing is returned unchanged.
 */
export function setProjectRoutingInEsqlQuery(
  queryString: string,
  projectRouting: string | undefined
): string {
  let withoutRouting = queryString;
  try {
    const routingInstructions = (EsqlQuery.fromSrc(queryString).ast.header ?? []).filter(
      isProjectRoutingInstruction
    );
    const hasRouting =
      projectRouting === undefined
        ? routingInstructions.length === 0
        : routingInstructions.length === 1 &&
          getProjectRoutingFromEsqlQuery(queryString) === projectRouting;
    if (hasRouting) {
      return queryString;
    }
    // Remove from the end, so earlier locations stay valid. Locations include the semicolon.
    for (const { location } of [...routingInstructions].reverse()) {
      withoutRouting =
        withoutRouting.slice(0, location.min) +
        withoutRouting.slice(location.max + 1).replace(/^\s*/, '');
    }
  } catch {
    return queryString;
  }

  if (projectRouting === undefined) {
    return withoutRouting.replace(/^\s*/, '');
  }
  const value = projectRouting.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return `SET ${SettingNames.PROJECT_ROUTING} = "${value}";\n${withoutRouting.replace(/^\s*/, '')}`;
}
