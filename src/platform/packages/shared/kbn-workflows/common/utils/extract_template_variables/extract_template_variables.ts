/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Filter } from 'liquidjs';
import { createWorkflowLiquidEngine } from '../create_workflow_liquid_engine/create_workflow_liquid_engine';

const liquidEngine = createWorkflowLiquidEngine({
  strictFilters: false,
  strictVariables: false,
});

function isLiteral(value: string): boolean {
  // Check if it's a string literal (quoted with ' or ")
  if (
    (value.startsWith("'") && value.endsWith("'")) ||
    (value.startsWith('"') && value.endsWith('"'))
  ) {
    return true;
  }

  return !Number.isNaN(Number.parseFloat(value));
}

/**
 * Extracts template variables from a Liquid template string.
 *
 * This function parses a Liquid template and returns an array of variable paths that are referenced
 * in the template. It handles various Liquid constructs including conditionals, loops, filters, and
 * more, while filtering out local variables (like loop iterators) and correctly handling array/object
 * access patterns.
 *
 * **Key behaviors:**
 * - **Local variables are excluded**: Variables created by `for`, `assign`, `capture`, and `tablerow`
 *   tags are not included in the output since they're not external inputs to the template.
 * - **Literal array/object access is preserved**: When accessing arrays or objects with literal indices
 *   (numbers or quoted strings), the full path is returned.
 * - **Variable references in brackets are truncated**: When a variable is used as an index/key
 *   (e.g., `items[i]` where `i` is a variable), the path is truncated at that point since the full
 *   path cannot be statically determined.
 * - **Expression-filter strings are scanned too**: Liquid does not report names inside a string
 *   argument. Filters such as `where_exp` and `reject_exp` evaluate that string as its own
 *   expression, so the same extractor runs on it. The filter's item name (`v`, `a`) is local.
 *
 * @param template - A Liquid template string to parse
 * @returns An array of unique variable paths referenced in the template
 *
 * @example
 * ```typescript
 * // Returns: ['user.name', 'order.id']
 * extractTemplateVariables('Hello {{ user.name }}, order {{ order.id }}');
 *
 * // Returns: ['items[0].name', 'items[1].price']
 * extractTemplateVariables('{{ items[0].name }} - {{ items[1].price }}');
 *
 * // Returns: ['items'] (i is a local loop variable)
 * extractTemplateVariables('{% for i in (1..5) %}{{ items[i] }}{% endfor %}');
 *
 * // Returns: ['users.info.addresses'] (name is a variable reference)
 * extractTemplateVariables('{{ users.info.addresses[name].postalCode }}');
 *
 * // Returns: ['data.items["key"].value'] ("key" is a string literal)
 * extractTemplateVariables('{{ data.items["key"].value }}');
 * ```
 */
export function extractTemplateVariables(template: string): string[] {
  const globalVars = liquidEngine.globalFullVariablesSync(template);
  const truncatedVars: string[] = [];

  // Truncate variable paths at dynamic bracket accesses
  // e.g., items[i].name  =>  items
  globalVars.forEach((varPath) => {
    let isBracketOpen = false;
    let valueInBrackets = '';
    let resultVariable = '';

    for (let i = 0; i < varPath.length; i++) {
      const currentChar = varPath[i];

      if (currentChar === '[') {
        isBracketOpen = true;
      } else if (currentChar === ']') {
        isBracketOpen = false;
        if (!isLiteral(valueInBrackets)) {
          break;
        }

        resultVariable += `[${valueInBrackets}]`;
        valueInBrackets = '';
      } else if (isBracketOpen) {
        valueInBrackets += currentChar;
      } else {
        resultVariable += currentChar;
      }
    }

    if (resultVariable) {
      truncatedVars.push(resultVariable);
    }
  });

  truncatedVars.push(...variablesInFilterExpressions(template));

  return Array.from(new Set(truncatedVars));
}

/**
 * Names inside `*_exp` filter expressions (`where_exp`, `reject_exp`, …).
 * Custom until Liquid's `globalFullVariablesSync` reports them:
 * https://github.com/harttle/liquidjs/issues/1075
 */
function variablesInFilterExpressions(template: string): string[] {
  const paths: string[] = [];
  for (const { itemName, expression } of expressionFilterStrings(template)) {
    for (const path of extractTemplateVariables(`{{ ${expression} }}`)) {
      if (!isFilterItemPath(path, itemName)) {
        paths.push(path);
      }
    }
  }
  return paths;
}

/**
 * String arguments of `*_exp` filters (`where_exp`, `reject_exp`, …).
 * Liquid evaluates each one as an expression and does not include its names in the outer scan.
 */
function expressionFilterStrings(
  template: string
): Array<{ itemName: string | undefined; expression: string }> {
  const found: Array<{ itemName: string | undefined; expression: string }> = [];
  const seen = new Set<object>();

  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') {
      return;
    }
    if (seen.has(node)) {
      return;
    }
    seen.add(node);

    if (Array.isArray(node)) {
      for (const item of node) {
        walk(item);
      }
      return;
    }

    if (node instanceof Filter && node.name.endsWith('_exp')) {
      const expression = quotedArg(node.args[1]);
      if (expression) {
        found.push({ itemName: quotedArg(node.args[0]), expression });
      }
    }

    for (const value of Object.values(node)) {
      walk(value);
    }
  };

  walk(liquidEngine.parse(template));
  return found;
}

/** Unquoted text of a `'…'` / `"…"` filter argument. */
function quotedArg(arg: unknown): string | undefined {
  if (!arg || typeof arg !== 'object' || !('content' in arg) || !('getText' in arg)) {
    return undefined;
  }
  const token = arg as { content: unknown; getText: () => string };
  if (typeof token.content !== 'string' || typeof token.getText !== 'function') {
    return undefined;
  }
  const raw = token.getText();
  if (!raw.startsWith("'") && !raw.startsWith('"')) {
    return undefined;
  }
  return token.content;
}

/** `where_exp: 'v', …` binds `v` and `v.*` only inside that expression. */
function isFilterItemPath(path: string, itemName: string | undefined): boolean {
  if (!itemName) {
    return false;
  }
  return path === itemName || path.startsWith(`${itemName}.`) || path.startsWith(`${itemName}[`);
}
