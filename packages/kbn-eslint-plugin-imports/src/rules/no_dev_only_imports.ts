/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { dirname } from 'path';
import type { CreateOnceRule } from '@oxlint/plugins';
import { REPO_ROOT } from '@kbn/repo-info';
import type { ModuleId } from '@kbn/repo-source-classifier';

import type { Importer } from '../helpers/ast';
import { visitAllImportStatements } from '../helpers/visit_all_import_statements';
import { getRepoSourceClassifier } from '../helpers/repo_source_classifier';
import { getImportResolver } from '../get_import_resolver';
import { formatSuggestions } from '../helpers/report';
import { isDevOnlyPackage } from '../helpers/groups';

const SUGGESTION = formatSuggestions([
  'A devOnly package is omitted from production builds and can only be imported by other devOnly packages, tests, or tooling.',
  'If you only need types, convert this to a type-only import (`import type` / `export type`).',
  'If this file is a test or tool, name or place it so it is classified as such (e.g. `*.test.ts`, `mocks/`, `scripts/`).',
  'If this package itself should not ship in production, set `"devOnly": true` in its kibana.jsonc.',
]);

const mayImportDevOnlyPackage = (from: ModuleId): boolean =>
  !from.manifest ||
  isDevOnlyPackage(from) ||
  from.type === 'tests or mocks' ||
  from.type === 'tooling';

const isStrictlyTypeOnlyImport = (importer: Importer): boolean => {
  if (importer.type === 'ImportDeclaration') {
    return (
      importer.importKind === 'type' ||
      (importer.specifiers.length > 0 &&
        importer.specifiers.every(
          (specifier) => specifier.type === 'ImportSpecifier' && specifier.importKind === 'type'
        ))
    );
  }

  if (importer.type === 'ExportNamedDeclaration') {
    return (
      importer.exportKind === 'type' ||
      (importer.specifiers.length > 0 &&
        importer.specifiers.every(
          (specifier) => specifier.type === 'ExportSpecifier' && specifier.exportKind === 'type'
        ))
    );
  }

  if (importer.type === 'ExportAllDeclaration') {
    return importer.exportKind === 'type';
  }

  return false;
};

export const NoDevOnlyImportsRule: CreateOnceRule = {
  meta: {
    docs: {
      url: 'https://github.com/elastic/kibana/blob/main/packages/kbn-eslint-plugin-imports/README.mdx#kbnimportsno_dev_only_imports',
    },
    messages: {
      DEV_ONLY_IMPORT: `⚠ Illegal import statement: "{{importerPackage}}" is importing devOnly package "{{importedPackage}}". File: {{sourcePath}}\n{{suggestion}}\n`,
    },
  },
  createOnce(context) {
    return visitAllImportStatements(() => {
      const resolver = getImportResolver(context);
      const classifier = getRepoSourceClassifier(resolver);
      const sourcePath = context.physicalFilename;
      const self = classifier.classify(sourcePath);

      if (mayImportDevOnlyPackage(self)) {
        return false;
      }

      const ownDirname = dirname(sourcePath);
      const relativePath = sourcePath.replace(REPO_ROOT, '').replace(/^\//, '');

      return (req, { node, importer }) => {
        if (req === null || isStrictlyTypeOnlyImport(importer)) {
          return;
        }

        const result = resolver.resolve(req, ownDirname);
        if (result?.type !== 'file' || result.nodeModule) {
          return;
        }

        const imported = classifier.classify(result.absolute);
        if (!isDevOnlyPackage(imported)) {
          return;
        }

        context.report({
          node,
          messageId: 'DEV_ONLY_IMPORT',
          data: {
            importerPackage: self.pkgInfo?.pkgId ?? 'unknown',
            importedPackage: imported.pkgInfo?.pkgId ?? 'unknown',
            sourcePath: relativePath,
            suggestion: SUGGESTION,
          },
        });
      };
    });
  },
};
