/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

const Path = require('path');

const collectRequiredSources = (node, sources) => {
  if (!node || typeof node !== 'object') {
    return;
  }

  if (
    node.type === 'CallExpression' &&
    node.callee.type === 'Identifier' &&
    node.callee.value === 'require' &&
    node.arguments[0]?.expression.type === 'StringLiteral'
  ) {
    sources.add(node.arguments[0].expression.value);
  }

  for (const value of Object.values(node)) {
    if (Array.isArray(value)) {
      value.forEach((child) => collectRequiredSources(child, sources));
    } else if (value && typeof value === 'object') {
      collectRequiredSources(value, sources);
    }
  }
};

/**
 * Select named re-export sources that have no explicit eager use in this file.
 * @param {string} path
 * @param {string} [source]
 * @param {import('@swc/core').Program} [ast]
 * @returns {string[]}
 */
const getLazyReexportSources = (path, source = '', ast = undefined) => {
  if (
    !source.includes('export') ||
    !source.includes('from') ||
    /(?:^|[\\/])node_modules[\\/]/.test(path)
  ) {
    return [];
  }

  const { body } = ast ?? require('@swc/core').parseSync(source, getNodeRegisterParserConfig(path));
  const eagerSources = new Set();
  const lazySources = new Set();

  for (const statement of body) {
    if (!statement.source || statement.typeOnly) {
      continue;
    }

    const { value } = statement.source;
    if (statement.type === 'ExportNamedDeclaration') {
      if (statement.specifiers.some((specifier) => specifier.type === 'ExportNamespaceSpecifier')) {
        eagerSources.add(value);
      } else if (statement.specifiers.some((specifier) => !specifier.isTypeOnly)) {
        lazySources.add(value);
      }
    } else if (
      statement.type === 'ExportAllDeclaration' ||
      (statement.type === 'ImportDeclaration' &&
        (statement.specifiers.length === 0 ||
          statement.specifiers.some((specifier) => !specifier.isTypeOnly)))
    ) {
      eagerSources.add(value);
    }
  }

  if (lazySources.size === 0) {
    return [];
  }

  collectRequiredSources({ body }, eagerSources);
  return [...lazySources].filter((sourcePath) => !eagerSources.has(sourcePath));
};

/**
 * @param {string} path
 * @returns {import('@swc/core').ParserConfig}
 */
function getNodeRegisterParserConfig(path) {
  const ext = Path.extname(path);

  if (ext === '.js' || ext === '.mjs' || ext === '.jsx') {
    return {
      syntax: 'ecmascript',
      jsx: true,
      decorators: true,
    };
  }

  return {
    syntax: 'typescript',
    tsx: ext === '.tsx',
    decorators: true,
  };
}

/**
 * @param {string} path
 * @param {{ inlineSourceMaps?: boolean, inlineSourcesContent?: boolean, source?: string, ast?: import('@swc/core').Program }} options
 */
function getNodeRegisterSwcConfig(path, options = {}) {
  const { inlineSourceMaps = false, inlineSourcesContent = true, source, ast } = options;
  const lazy = getLazyReexportSources(path, source, ast);
  const reactTransform =
    Path.extname(path) === '.ts'
      ? {}
      : /** @type {const} */ ({
          react: {
            runtime: 'automatic',
            development: process.env.NODE_ENV !== 'production',
            importSource: '@emotion/react',
          },
        });

  return /** @type {const} */ ({
    filename: path,
    swcrc: false,
    configFile: false,
    sourceMaps: inlineSourceMaps ? 'inline' : true,
    inlineSourcesContent,
    jsc: {
      parser: getNodeRegisterParserConfig(path),
      target: 'es2022',
      keepClassNames: true,
      externalHelpers: true,
      transform: {
        legacyDecorator: true,
        decoratorMetadata: true,
        ...reactTransform,
      },
    },
    module: {
      type: 'commonjs',
      ...(lazy.length > 0 ? { lazy } : {}),
    },
  });
}

module.exports = { getNodeRegisterParserConfig, getNodeRegisterSwcConfig, getLazyReexportSources };
