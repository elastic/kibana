/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

const tsEstree = require('@typescript-eslint/typescript-estree');
const {
  collectCallSiteInfo,
  computeRegisteringFunctions,
  getEffectiveParent,
  isCallableDefinition,
} = require('./no_conditional_saved_object_type_registration_call_graph');

const esTypes = tsEstree.AST_NODE_TYPES;

const ERROR_MESSAGE =
  'Saved object type registration must be unconditional. Move savedObjects.registerType() outside conditional control flow to avoid migration ON/OFF conflicts.';

const CONDITIONAL_NODE_TYPES = new Set([
  esTypes.IfStatement,
  esTypes.SwitchCase,
  esTypes.ConditionalExpression,
  esTypes.ForStatement,
  esTypes.ForInStatement,
  esTypes.ForOfStatement,
  esTypes.WhileStatement,
  esTypes.DoWhileStatement,
]);

const SHORT_CIRCUIT_OPERATORS = new Set(['&&', '||', '??']);

/** @typedef {import("@typescript-eslint/typescript-estree").TSESTree.CallExpression} CallExpression */
/** @typedef {import("@typescript-eslint/typescript-estree").TSESTree.MemberExpression} MemberExpression */
/** @typedef {import("@typescript-eslint/typescript-estree").TSESTree.Node} Node */

const isSavedObjectsObject = (node) => {
  switch (node.type) {
    case esTypes.Identifier:
      return node.name === 'savedObjects';
    case esTypes.MemberExpression:
      return (
        !node.computed &&
        node.property.type === esTypes.Identifier &&
        node.property.name === 'savedObjects'
      );
    default:
      return false;
  }
};

const isSavedObjectsRegisterTypeCall = (node) => {
  if (node.callee.type !== esTypes.MemberExpression || node.callee.computed) {
    return false;
  }

  const callee = /** @type {MemberExpression} */ (node.callee);
  return (
    callee.property.type === esTypes.Identifier &&
    callee.property.name === 'registerType' &&
    isSavedObjectsObject(callee.object)
  );
};

const statementCanExitAbruptly = (node, inTryWithCatch = false) => {
  if (!node) {
    return false;
  }

  switch (node.type) {
    case esTypes.ReturnStatement:
      return true;
    case esTypes.ThrowStatement:
      return !inTryWithCatch;
    case esTypes.BlockStatement:
      return node.body.some((statement) => statementCanExitAbruptly(statement, inTryWithCatch));
    case esTypes.IfStatement:
      return (
        statementCanExitAbruptly(node.consequent, inTryWithCatch) ||
        statementCanExitAbruptly(node.alternate, inTryWithCatch)
      );
    case esTypes.SwitchStatement:
      return node.cases.some((switchCase) =>
        switchCase.consequent.some((statement) =>
          statementCanExitAbruptly(statement, inTryWithCatch)
        )
      );
    case esTypes.TryStatement:
      return (
        statementCanExitAbruptly(node.block, inTryWithCatch || Boolean(node.handler)) ||
        statementCanExitAbruptly(node.handler?.body, inTryWithCatch) ||
        statementCanExitAbruptly(node.finalizer, inTryWithCatch)
      );
    case esTypes.ForStatement:
    case esTypes.ForInStatement:
    case esTypes.ForOfStatement:
    case esTypes.WhileStatement:
    case esTypes.DoWhileStatement:
    case esTypes.LabeledStatement:
    case esTypes.WithStatement:
      return statementCanExitAbruptly(node.body, inTryWithCatch);
    default:
      return false;
  }
};

const hasConditionalAncestor = (node, ancestors) => {
  const step = (index, child) => {
    if (index < 0) {
      return false;
    }
    const ancestor = ancestors[index];
    if (CONDITIONAL_NODE_TYPES.has(ancestor.type)) {
      return true;
    }
    if (
      ancestor.type === esTypes.LogicalExpression &&
      ancestor.right === child &&
      SHORT_CIRCUIT_OPERATORS.has(ancestor.operator)
    ) {
      return true;
    }
    return step(index - 1, ancestor);
  };

  return step(ancestors.length - 1, node);
};

const hasPrecedingExitGuard = (node, ancestors) => {
  const step = (index, child) => {
    if (index < 0) {
      return false;
    }

    const ancestor = ancestors[index];
    if (ancestor.type === esTypes.BlockStatement || ancestor.type === esTypes.Program) {
      const statementIndex = ancestor.body.indexOf(/** @type {any} */ (child));
      if (
        statementIndex > 0 &&
        ancestor.body
          .slice(0, statementIndex)
          .some((statement) => statementCanExitAbruptly(statement))
      ) {
        return true;
      }
    }

    if (isCallableDefinition(ancestor, getEffectiveParent(ancestors, index))) {
      return false;
    }

    return step(index - 1, ancestor);
  };

  return step(ancestors.length - 1, node);
};

const isConditionallyExecuted = (node, ancestors) =>
  hasConditionalAncestor(node, ancestors) || hasPrecedingExitGuard(node, ancestors);

const analyzeFile = (sourceCode, context) => {
  const { directCalls, helperCalls, directRegisteringFns, callersOf } = collectCallSiteInfo(
    sourceCode.ast,
    sourceCode,
    isSavedObjectsRegisterTypeCall
  );
  const registeringFns = computeRegisteringFunctions(directRegisteringFns, callersOf);

  const reported = new Set([
    ...directCalls
      .filter(({ call, ancestors }) => isConditionallyExecuted(call, ancestors))
      .map(({ call }) => call),
    ...helperCalls
      .filter(
        ({ call, target, ancestors }) =>
          registeringFns.has(target) && isConditionallyExecuted(call, ancestors)
      )
      .map(({ call }) => call),
  ]);

  reported.forEach((node) => {
    context.report({
      node,
      message: ERROR_MESSAGE,
    });
  });
};

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Disallow conditional saved objects type registration',
      category: 'Best Practices',
      recommended: true,
    },
    schema: [],
  },
  createOnce(context) {
    /** @type {import('eslint').SourceCode} */
    let sourceCode;
    let hasRegisterTypeCall = false;

    return {
      before() {
        sourceCode = context.sourceCode;
        hasRegisterTypeCall = false;
      },
      CallExpression(node) {
        if (
          !hasRegisterTypeCall &&
          isSavedObjectsRegisterTypeCall(/** @type {CallExpression} */ (node))
        ) {
          hasRegisterTypeCall = true;
        }
      },
      'Program:exit'() {
        if (!hasRegisterTypeCall) {
          return;
        }
        analyzeFile(sourceCode, context);
      },
    };
  },
};
