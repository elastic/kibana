/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { CreateOnceRule, ESTree, Scope, SourceCode, Variable } from '@oxlint/plugins';

type IdentifierNode = Extract<ESTree.Node, { type: 'Identifier' }>;
type PropertyNode = Extract<ESTree.Node, { type: 'Property' }>;

const GLOBAL_WINDOW_NAMES = new Set(['window', 'globalThis', 'self']);

// Matches CSS width media features inside parentheses:
// - Colon syntax: (min-width: ...), (max-width: ...), (width: ...), (min-device-width: ...), etc.
// - Level 4 range syntax: (width >= ...), (width < ...), (... <= width), (... <= width <= ...), (width = ...)
const WIDTH_MEDIA_FEATURE_RE =
  /\(\s*(?:(?:min-|max-)?(?:device-)?width\s*:|(?:device-)?width\s*(?:<=|>=|<|>|=)|[^()]*?(?:<=|>=|<|>|=)\s*(?:device-)?width\b)/i;

const MEDIA_AT_RULE_RE = /@media\b/gi;
const CSS_COMMENT_RE = /\/\*[\s\S]*?\*\//g;

const getPropertyName = (node: ESTree.MemberExpression): string | null => {
  if (!node.computed && node.property.type === 'Identifier') {
    return node.property.name;
  }
  if (
    node.computed &&
    node.property.type === 'Literal' &&
    typeof node.property.value === 'string'
  ) {
    return node.property.value;
  }
  return null;
};

const getPatternPropertyKeyName = (prop: PropertyNode): string | null => {
  if (!prop.computed && prop.key.type === 'Identifier') {
    return prop.key.name;
  }
  if (prop.key.type === 'Literal' && typeof prop.key.value === 'string') {
    return prop.key.value;
  }
  return null;
};

const findVariable = (sourceCode: SourceCode, identifier: IdentifierNode): Variable | null => {
  for (let scope: Scope | null = sourceCode.getScope(identifier); scope; scope = scope.upper) {
    const variable = scope.variables.find(({ name }) => name === identifier.name);
    if (variable) return variable;
  }
  return null;
};

const isLocallyDeclared = (sourceCode: SourceCode, identifier: IdentifierNode): boolean => {
  const variable = findVariable(sourceCode, identifier);
  return Boolean(variable && variable.defs.length > 0);
};

const isGlobalWindowIdentifier = (
  sourceCode: SourceCode,
  node: ESTree.Node | null | undefined
): boolean =>
  node?.type === 'Identifier' &&
  GLOBAL_WINDOW_NAMES.has(node.name) &&
  !isLocallyDeclared(sourceCode, node);

const resolveStaticInit = (
  sourceCode: SourceCode,
  identifier: IdentifierNode
): ESTree.Expression | null => {
  const variable = findVariable(sourceCode, identifier);
  if (!variable || variable.defs.length !== 1) return null;
  const def = variable.defs[0];
  if (def.type !== 'Variable' || def.node.type !== 'VariableDeclarator' || !def.node.init) {
    return null;
  }
  const writeCount = variable.references.filter((ref) => ref.isWrite()).length;
  if (writeCount > 1) return null;
  return def.node.init;
};

const isGlobalMatchMediaCallee = (callee: ESTree.Node, sourceCode: SourceCode): boolean => {
  if (callee.type === 'Identifier') {
    return callee.name === 'matchMedia' && !isLocallyDeclared(sourceCode, callee);
  }
  if (callee.type === 'MemberExpression') {
    return (
      getPropertyName(callee) === 'matchMedia' &&
      isGlobalWindowIdentifier(sourceCode, callee.object)
    );
  }
  return false;
};

const getTemplateString = (node: ESTree.TemplateLiteral): string =>
  node.quasis.map((quasi) => quasi.value.cooked ?? quasi.value.raw).join('__EXPR__');

const getStaticString = (
  node: ESTree.Node | null | undefined,
  sourceCode: SourceCode,
  resolveIdentifiers: boolean,
  seen: Set<ESTree.Node> = new Set()
): string | null => {
  if (!node || seen.has(node)) return null;
  if (node.type === 'Literal' && typeof node.value === 'string') {
    return node.value;
  }
  if (node.type === 'TemplateLiteral') {
    return getTemplateString(node);
  }
  if (node.type === 'BinaryExpression' && node.operator === '+') {
    const left = getStaticString(node.left, sourceCode, resolveIdentifiers, seen);
    const right = getStaticString(node.right, sourceCode, resolveIdentifiers, seen);
    if (left === null && right === null) return null;
    return `${left ?? '__EXPR__'}${right ?? '__EXPR__'}`;
  }
  if (resolveIdentifiers && node.type === 'Identifier') {
    const init = resolveStaticInit(sourceCode, node);
    if (!init) return null;
    seen.add(node);
    return getStaticString(init, sourceCode, resolveIdentifiers, seen);
  }
  return null;
};

const hasRawWidthMediaQuery = (text: string): boolean => {
  if (!text || !text.includes('@')) return false;
  const cleaned = text.replace(CSS_COMMENT_RE, '');
  MEDIA_AT_RULE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = MEDIA_AT_RULE_RE.exec(cleaned)) !== null) {
    const rest = cleaned.slice(match.index + match[0].length);
    const endIdx = rest.search(/[{;}]/);
    const prelude = endIdx === -1 ? rest : rest.slice(0, endIdx);
    if (WIDTH_MEDIA_FEATURE_RE.test(prelude)) {
      return true;
    }
  }
  return false;
};

const hasWidthMediaFeatureInNode = (
  node: ESTree.Node | null | undefined,
  sourceCode: SourceCode,
  seen: Set<ESTree.Node> = new Set()
): boolean => {
  if (!node || seen.has(node)) return false;
  if (node.type === 'ConditionalExpression') {
    return (
      hasWidthMediaFeatureInNode(node.consequent, sourceCode, seen) ||
      hasWidthMediaFeatureInNode(node.alternate, sourceCode, seen)
    );
  }
  const str = getStaticString(node, sourceCode, true, seen);
  return Boolean(str && WIDTH_MEDIA_FEATURE_RE.test(str));
};

const isInsideStringConcat = (node: ESTree.Node): boolean =>
  node.parent?.type === 'BinaryExpression' && node.parent.operator === '+';

const isMatchMediaQueryArg = (node: ESTree.Node, sourceCode: SourceCode): boolean =>
  node.parent?.type === 'CallExpression' &&
  node.parent.arguments[0] === node &&
  isGlobalMatchMediaCallee(node.parent.callee, sourceCode);

export const NoViewportWidthBreakpoints: CreateOnceRule = {
  meta: {
    type: 'suggestion',
    docs: {
      description:
        'Warn on raw viewport width @media queries, window.innerWidth reads, and width matchMedia() calls in app UI code.',
    },
    schema: [],
    messages: {
      rawWidthMediaQuery:
        "Replace raw width @media queries with EUI breakpoint mixins from @elastic/eui — pass the full useEuiTheme() context (e.g. [euiMaxBreakpoint(euiThemeContext, 'm')] or [euiMinBreakpoint(euiThemeContext, 'l')]) or use the hook variants (useEuiBreakpoint, useEuiMinBreakpoint, useEuiMaxBreakpoint) — or use intrinsic flex/grid wrapping when layout depends on local space. Raw width @media rules measure the browser window instead of #app-main-container, which narrows when the side nav, sidebars, or push flyouts are open. If this style intentionally targets the browser viewport (for example, a portaled overlay on document.body), suppress with `// eslint-disable-next-line @kbn/chrome/no_viewport_width_breakpoints -- <reason>`. See docs-dev/chrome/responsive-breakpoints.md.",
      windowInnerWidth:
        "Replace window.innerWidth with EUI breakpoint hooks from @elastic/eui (useCurrentEuiBreakpoint(), useIsWithinBreakpoints(['xs', 's']), useIsWithinMinBreakpoint('l'), useIsWithinMaxBreakpoint('m')), <EuiShowFor>/<EuiHideFor>, or a ResizeObserver on the target element ref (for flyout push thresholds, use EuiFlyout's pushMinBreakpoint prop). window.innerWidth measures the browser window instead of #app-main-container, which narrows when the side nav, sidebars, or push flyouts are open. If you intentionally need browser viewport coordinates (for example, clamping a portaled overlay or recording viewport telemetry), suppress with `// eslint-disable-next-line @kbn/chrome/no_viewport_width_breakpoints -- <reason>`. See docs-dev/chrome/responsive-breakpoints.md.",
      widthMatchMedia:
        "Replace width-based matchMedia() calls with EUI breakpoint hooks from @elastic/eui (useCurrentEuiBreakpoint(), useIsWithinBreakpoints(['xs', 's']), useIsWithinMinBreakpoint('l'), useIsWithinMaxBreakpoint('m')), <EuiShowFor>/<EuiHideFor>, or a ResizeObserver on the target element ref. matchMedia() measures the browser window instead of #app-main-container, which narrows when the side nav, sidebars, or push flyouts are open. If you intentionally need a browser viewport query (for example, for a portaled overlay on document.body), suppress with `// eslint-disable-next-line @kbn/chrome/no_viewport_width_breakpoints -- <reason>`. See docs-dev/chrome/responsive-breakpoints.md.",
    },
  },
  createOnce(context) {
    let sourceCode: SourceCode;

    const checkMediaStringNode = (node: ESTree.Node, text: string): void => {
      if (node.parent?.type === 'TSLiteralType') return;
      if (isMatchMediaQueryArg(node, sourceCode)) return;
      if (hasRawWidthMediaQuery(text)) {
        context.report({ node, messageId: 'rawWidthMediaQuery' });
      }
    };

    return {
      before() {
        sourceCode = context.sourceCode;
      },
      Literal(node) {
        if (typeof node.value !== 'string' || isInsideStringConcat(node)) return;
        checkMediaStringNode(node, node.value);
      },
      TemplateLiteral(node) {
        if (isInsideStringConcat(node)) return;
        checkMediaStringNode(node, getTemplateString(node));
      },
      BinaryExpression(node) {
        if (node.operator !== '+' || isInsideStringConcat(node)) return;
        const text = getStaticString(node, sourceCode, false);
        if (text) {
          checkMediaStringNode(node, text);
        }
      },
      MemberExpression(node) {
        if (getPropertyName(node) !== 'innerWidth') return;
        if (!isGlobalWindowIdentifier(sourceCode, node.object)) return;
        if (node.parent?.type === 'AssignmentExpression' && node.parent.left === node) return;
        context.report({ node, messageId: 'windowInnerWidth' });
      },
      VariableDeclarator(node) {
        if (node.id.type !== 'ObjectPattern') return;
        if (!isGlobalWindowIdentifier(sourceCode, node.init)) return;
        for (const prop of node.id.properties) {
          if (prop.type === 'Property' && getPatternPropertyKeyName(prop) === 'innerWidth') {
            context.report({ node: prop, messageId: 'windowInnerWidth' });
          }
        }
      },
      CallExpression(node) {
        if (node.arguments.length === 0) return;
        if (!isGlobalMatchMediaCallee(node.callee, sourceCode)) return;
        if (hasWidthMediaFeatureInNode(node.arguments[0], sourceCode)) {
          context.report({ node, messageId: 'widthMatchMedia' });
        }
      },
    };
  },
};
