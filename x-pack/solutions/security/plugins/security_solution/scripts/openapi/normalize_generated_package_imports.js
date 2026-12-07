/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const fs = require('fs');
const path = require('path');
const ts = require('typescript');
const { REPO_ROOT } = require('@kbn/repo-info');

const packages = [
  ['@kbn/security-solution-detection-common', 'kbn-security-solution-detection-common'],
  ['@kbn/security-solution-endpoint-common', 'kbn-security-solution-endpoint-common'],
  [
    '@kbn/security-solution-entity-analytics-common',
    'kbn-security-solution-entity-analytics-common',
  ],
];

const generatedClients = [
  'x-pack/solutions/security/packages/test-api-clients/scout/detections.gen.ts',
  'x-pack/solutions/security/packages/test-api-clients/scout/endpoint_management.gen.ts',
  'x-pack/solutions/security/packages/test-api-clients/scout/entity_analytics.gen.ts',
  'x-pack/solutions/security/packages/test-api-clients/supertest/detections.gen.ts',
  'x-pack/solutions/security/packages/test-api-clients/supertest/endpoint_management.gen.ts',
  'x-pack/solutions/security/packages/test-api-clients/supertest/entity_analytics.gen.ts',
  'x-pack/solutions/security/plugins/security_solution/common/api/quickstart_client.gen.ts',
];

const packageExports = new Map(
  packages.map(([id, directory]) => {
    const indexPath = path.join(
      REPO_ROOT,
      'x-pack/solutions/security/packages',
      directory,
      'index.ts'
    );
    const source = ts.createSourceFile(
      indexPath,
      fs.readFileSync(indexPath, 'utf8'),
      ts.ScriptTarget.Latest,
      true
    );
    const aliases = new Map();
    const used = new Set();
    for (const statement of source.statements) {
      if (
        ts.isExportDeclaration(statement) &&
        statement.moduleSpecifier &&
        ts.isStringLiteral(statement.moduleSpecifier) &&
        statement.exportClause &&
        ts.isNamedExports(statement.exportClause)
      ) {
        const modulePath = statement.moduleSpecifier.text;
        for (const element of statement.exportClause.elements) {
          const sourceName = element.propertyName?.text ?? element.name.text;
          const alias = element.name.text;
          aliases.set(`${modulePath}:${sourceName}`, alias);
          used.add(alias);
        }
      }
    }
    return [id, { indexPath, aliases, used, additions: [] }];
  })
);

for (const clientPath of generatedClients) {
  const absolutePath = path.join(REPO_ROOT, clientPath);
  let content = fs.readFileSync(absolutePath, 'utf8');
  const source = ts.createSourceFile(absolutePath, content, ts.ScriptTarget.Latest, true);
  const edits = [];

  for (const statement of source.statements) {
    if (
      ts.isImportDeclaration(statement) &&
      ts.isStringLiteral(statement.moduleSpecifier) &&
      statement.importClause?.namedBindings &&
      ts.isNamedImports(statement.importClause.namedBindings)
    ) {
      const specifier = statement.moduleSpecifier.text;
      const packageId = packages.find(([id]) => specifier.startsWith(`${id}/common/`))?.[0];
      if (packageId) {
        const modulePath = `.${specifier.slice(packageId.length)}`;
        const packageInfo = packageExports.get(packageId);
        for (const element of statement.importClause.namedBindings.elements) {
          const sourceName = element.propertyName?.text ?? element.name.text;
          const key = `${modulePath}:${sourceName}`;
          let alias = packageInfo.aliases.get(key);
          if (!alias) {
            const moduleLabel = modulePath.split('/').slice(-2).join('_').replace(/\W/g, '_');
            const base = `client_${moduleLabel}_${sourceName}`;
            alias = base;
            let suffix = 2;
            while (packageInfo.used.has(alias)) {
              alias = `${base}_${suffix++}`;
            }
            packageInfo.aliases.set(key, alias);
            packageInfo.used.add(alias);
            packageInfo.additions.push(
              `export type { ${sourceName} as ${alias} } from '${modulePath}';`
            );
          }
          if (alias !== sourceName) {
            edits.push({
              start: element.getStart(source),
              end: element.getEnd(),
              text: `${alias} as ${element.name.text}`,
            });
          }
        }
        edits.push({
          start: statement.moduleSpecifier.getStart(source),
          end: statement.moduleSpecifier.getEnd(),
          text: `'${packageId}'`,
        });
      }
    }
  }

  for (const { start, end, text } of edits.sort((left, right) => right.start - left.start)) {
    content = content.slice(0, start) + text + content.slice(end);
  }
  if (edits.length) {
    fs.writeFileSync(absolutePath, content);
  }
}

for (const { indexPath, additions } of packageExports.values()) {
  if (additions.length) {
    fs.appendFileSync(
      indexPath,
      `\n// Types consumed by generated Security Solution API clients.\n${additions.sort().join('\n')}\n`
    );
  }
}
