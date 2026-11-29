/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

const tsEstree = require('@typescript-eslint/typescript-estree');
const esTypes = tsEstree.AST_NODE_TYPES;

const UNWRAP_TYPES = new Set([
  esTypes.TSAsExpression,
  esTypes.TSSatisfiesExpression,
  esTypes.TSNonNullExpression,
  esTypes.TSTypeAssertion,
  esTypes.ChainExpression,
]);

const IGNORED_AST_KEYS = new Set(['parent', 'tokens', 'comments', 'loc', 'range']);

/** @typedef {import("@typescript-eslint/typescript-estree").TSESTree.CallExpression} CallExpression */
/** @typedef {import("@typescript-eslint/typescript-estree").TSESTree.Node} Node */

const unwrapExpression = (node) =>
  node && UNWRAP_TYPES.has(node.type)
    ? unwrapExpression(/** @type {{ expression: Node }} */ (node).expression)
    : node;

const isFunctionValue = (node) =>
  Boolean(
    node &&
      (node.type === esTypes.FunctionExpression || node.type === esTypes.ArrowFunctionExpression)
  );

const getEffectiveParent = (ancestors, index) => {
  if (index <= 0) {
    return undefined;
  }
  const parent = ancestors[index - 1];
  return UNWRAP_TYPES.has(parent.type) ? getEffectiveParent(ancestors, index - 1) : parent;
};

/** Checks whether a node is a named/bound callable definition rather than an inline callback. */
const isCallableDefinition = (node, parent) => {
  if (node.type === esTypes.FunctionDeclaration) {
    return true;
  }
  if (!isFunctionValue(node) || !parent) {
    return false;
  }

  switch (parent.type) {
    case esTypes.MethodDefinition:
      return parent.value === node;
    case esTypes.PropertyDefinition:
    case esTypes.Property:
      return unwrapExpression(parent.value) === node;
    case esTypes.VariableDeclarator:
      return unwrapExpression(parent.init) === node;
    case esTypes.AssignmentExpression:
      return unwrapExpression(parent.right) === node;
    case esTypes.ExportDefaultDeclaration:
      return unwrapExpression(parent.declaration) === node;
    default:
      return false;
  }
};

const findOwningCallable = (ancestors) => {
  const step = (index) => {
    if (index < 0) {
      return null;
    }
    return isCallableDefinition(ancestors[index], getEffectiveParent(ancestors, index))
      ? ancestors[index]
      : step(index - 1);
  };
  return step(ancestors.length - 1);
};

const findVariableInScope = (scope, name) =>
  scope ? scope.set?.get(name) ?? findVariableInScope(scope.upper, name) : null;

const resolveVariable = (sourceCode, identifier) =>
  findVariableInScope(sourceCode.getScope(identifier), identifier.name);

const findClassMemberCallable = (classBody, prop, isStatic) => {
  const member = classBody.body.find((item) => {
    const isMethod = item.type === esTypes.MethodDefinition && item.kind === 'method';
    const isField = item.type === esTypes.PropertyDefinition;
    return (
      (isMethod || isField) &&
      !item.computed &&
      Boolean(item.static) === isStatic &&
      item.key.type === prop.type &&
      item.key.name === prop.name &&
      isFunctionValue(unwrapExpression(item.value))
    );
  });

  return member ? unwrapExpression(member.value) ?? null : null;
};

const resolveClassBodyFromVariable = (variable) => {
  const match = (variable?.defs ?? []).find(
    (def) =>
      (def.type === 'ClassName' && def.node?.type === esTypes.ClassDeclaration) ||
      (def.type === 'Variable' &&
        def.node?.type === esTypes.VariableDeclarator &&
        unwrapExpression(def.node.init)?.type === esTypes.ClassExpression)
  );
  if (!match) {
    return null;
  }
  return match.type === 'ClassName' ? match.node.body : unwrapExpression(match.node.init).body;
};

const resolveCallableFromVariable = (variable, sourceCode, visited = new Set()) => {
  if (!variable || visited.has(variable)) {
    return null;
  }
  visited.add(variable);

  for (const def of variable.defs ?? []) {
    if (
      def.type === 'FunctionName' &&
      def.node?.type === esTypes.FunctionDeclaration &&
      def.node.body
    ) {
      return def.node;
    }
    if (def.type === 'Variable' && def.node?.type === esTypes.VariableDeclarator) {
      const init = unwrapExpression(def.node.init);
      if (isFunctionValue(init)) {
        return init;
      }
      if (init?.type === esTypes.Identifier) {
        return resolveCallableFromVariable(resolveVariable(sourceCode, init), sourceCode, visited);
      }
    }
  }

  const writeRef = (variable.references ?? []).find((ref) =>
    isFunctionValue(unwrapExpression(ref.writeExpr))
  );
  return writeRef ? unwrapExpression(writeRef.writeExpr) ?? null : null;
};

const getClassContextFromMember = (ancestors, memberIndex, member) => {
  const classBody = ancestors[memberIndex - 1];
  return classBody?.type === esTypes.ClassBody
    ? { classBody, isStatic: Boolean(member.static) }
    : null;
};

const findEnclosingClassContext = (ancestors) => {
  const step = (index) => {
    if (index < 0) {
      return null;
    }
    const ancestor = ancestors[index];
    const parent = getEffectiveParent(ancestors, index);

    switch (ancestor.type) {
      case esTypes.ArrowFunctionExpression:
        return step(index - 1);
      case esTypes.FunctionDeclaration:
        return null;
      case esTypes.FunctionExpression:
        return parent?.type === esTypes.MethodDefinition && parent.value === ancestor
          ? getClassContextFromMember(ancestors, ancestors.indexOf(parent), parent)
          : null;
      case esTypes.PropertyDefinition:
        return getClassContextFromMember(ancestors, index, ancestor);
      default:
        return step(index - 1);
    }
  };

  return step(ancestors.length - 1);
};

const resolveMemberCallTarget = (callee, ancestors, sourceCode) => {
  const prop = callee.property;
  const object = unwrapExpression(callee.object);
  if (
    callee.computed ||
    !object ||
    (prop.type !== esTypes.Identifier && prop.type !== esTypes.PrivateIdentifier)
  ) {
    return null;
  }

  if (object.type === esTypes.ThisExpression) {
    const owner = findEnclosingClassContext(ancestors);
    return owner ? findClassMemberCallable(owner.classBody, prop, owner.isStatic) : null;
  }

  if (object.type !== esTypes.Identifier || prop.type !== esTypes.Identifier) {
    return null;
  }

  const staticClassBody = resolveClassBodyFromVariable(resolveVariable(sourceCode, object));
  return staticClassBody ? findClassMemberCallable(staticClassBody, prop, true) : null;
};

const resolveCallTarget = (call, ancestors, sourceCode) => {
  const callee = unwrapExpression(call.callee);
  if (!callee) {
    return null;
  }

  switch (callee.type) {
    case esTypes.Identifier:
      return resolveCallableFromVariable(resolveVariable(sourceCode, callee), sourceCode);
    case esTypes.MemberExpression:
      return resolveMemberCallTarget(callee, ancestors, sourceCode);
    default:
      return null;
  }
};

/** Collects direct registration calls, same-file helper calls, and the reverse call graph. */
const collectCallSiteInfo = (root, sourceCode, isDirectRegistrationCall) => {
  /** @type {Array<{ call: CallExpression; ancestors: Node[] }>} */
  const directCalls = [];
  /** @type {Array<{ call: CallExpression; target: Node; ancestors: Node[] }>} */
  const helperCalls = [];
  /** @type {Set<Node>} */
  const directRegisteringFns = new Set();
  /** @type {Map<Node, Set<Node>>} */
  const callersOf = new Map();
  /** @type {Node[]} */
  const ancestors = [];

  const visit = (node) => {
    if (!node || typeof node.type !== 'string') {
      return;
    }

    if (node.type === esTypes.CallExpression) {
      const call = /** @type {CallExpression} */ (node);
      const snapshot = [...ancestors];
      const owner = findOwningCallable(snapshot);

      if (isDirectRegistrationCall(call)) {
        directCalls.push({ call, ancestors: snapshot });
        if (owner) {
          directRegisteringFns.add(owner);
        }
      } else {
        const target = resolveCallTarget(call, snapshot, sourceCode);
        if (target) {
          helperCalls.push({ call, target, ancestors: snapshot });
          if (owner) {
            const callers = callersOf.get(target) ?? new Set();
            callers.add(owner);
            callersOf.set(target, callers);
          }
        }
      }
    }

    ancestors.push(node);
    Object.keys(node)
      .filter((key) => !IGNORED_AST_KEYS.has(key))
      .forEach((key) => {
        const value = /** @type {any} */ (node)[key];
        if (Array.isArray(value)) {
          value.forEach(visit);
        } else if (value && typeof value === 'object') {
          visit(value);
        }
      });
    ancestors.pop();
  };

  visit(root);
  return { directCalls, helperCalls, directRegisteringFns, callersOf };
};

/** Computes all same-file callables that directly or transitively register a saved object type. */
const computeRegisteringFunctions = (directRegisteringFns, callersOf) => {
  const registeringFns = new Set(directRegisteringFns);
  const queue = [...directRegisteringFns];

  while (queue.length > 0) {
    const fn = queue.pop();
    for (const caller of callersOf.get(fn) ?? []) {
      if (!registeringFns.has(caller)) {
        registeringFns.add(caller);
        queue.push(caller);
      }
    }
  }

  return registeringFns;
};

module.exports = {
  collectCallSiteInfo,
  computeRegisteringFunctions,
  getEffectiveParent,
  isCallableDefinition,
};
