/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Reports the ways of loading liquidjs that `security_imports_restriction` cannot see: `import()`,
 * `require()`, `jest.requireActual()` and `import x = require()`. Static imports are checked by
 * `security_imports_restriction`, so type imports and helpers such as `toValue` stay allowed there.
 */

const ERROR_MSG =
  'Load liquidjs through @kbn/liquid-engine: create engines with createSafeLiquidEngine, the shared factory with no file loading and an explicit tag allowlist.';

/** @param {unknown} value */
const isLiquidjsSource = (value) =>
  typeof value === 'string' && (value === 'liquidjs' || value.startsWith('liquidjs/'));

/** @param {any} node */
const isStringLiteral = (node) =>
  Boolean(node) && node.type === 'Literal' && typeof node.value === 'string';

/** @param {any} callee */
const isRequireCallee = (callee) =>
  (callee.type === 'Identifier' && callee.name === 'require') ||
  (callee.type === 'MemberExpression' &&
    !callee.computed &&
    callee.object.type === 'Identifier' &&
    callee.property.type === 'Identifier' &&
    ((callee.object.name === 'jest' && callee.property.name === 'requireActual') ||
      (callee.object.name === 'vi' &&
        (callee.property.name === 'importActual' || callee.property.name === 'importMock'))));

/** @type {import("eslint").Rule.RuleModule} */
module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Disallow loading liquidjs dynamically outside @kbn/liquid-engine',
      category: 'Best Practices',
      recommended: false,
    },
    schema: [],
  },
  createOnce: (context) => ({
    ImportExpression(node) {
      if (isStringLiteral(node.source) && isLiquidjsSource(node.source.value)) {
        context.report({ node, message: ERROR_MSG });
      }
    },
    CallExpression(node) {
      const [firstArgument] = node.arguments;
      if (
        isRequireCallee(node.callee) &&
        isStringLiteral(firstArgument) &&
        isLiquidjsSource(firstArgument.value)
      ) {
        context.report({ node, message: ERROR_MSG });
      }
    },
    TSImportEqualsDeclaration(node) {
      const { importKind, moduleReference } = node;
      if (
        importKind !== 'type' &&
        moduleReference.type === 'TSExternalModuleReference' &&
        isStringLiteral(moduleReference.expression) &&
        isLiquidjsSource(moduleReference.expression.value)
      ) {
        context.report({ node, message: ERROR_MSG });
      }
    },
  }),
};
