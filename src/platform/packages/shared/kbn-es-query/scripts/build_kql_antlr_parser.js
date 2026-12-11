/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// Regenerates the ANTLR KQL parser from Elasticsearch's KqlBase.g4.
//
// Fetches the grammar unchanged from elastic/elasticsearch (main by default, or the ref given as the first
// argument), runs the ANTLR4 tool, renames the output to snake_case, fixes sibling imports and prepends the
// license header + `@ts-nocheck`. The grammar is committed (as kql_base.g4) next to the generated code so drift
// is visible.
//
// Prereqs: Node 20+, Java 11+, and either `antlr` (4.13.2) on PATH or ANTLR_JAR pointing to antlr-4.13.2-complete.jar.

const { spawnSync } = require('node:child_process');
const {
  readFileSync,
  writeFileSync,
  renameSync,
  rmSync,
  readdirSync,
  mkdirSync,
} = require('node:fs');
const { basename, extname, join } = require('node:path');
const { snakeCase } = require('lodash');

const REF = process.argv[2] || 'main';
const GRAMMAR_URL = `https://raw.githubusercontent.com/elastic/elasticsearch/${REF}/x-pack/plugin/kql/src/main/antlr/KqlBase.g4`;
const PARSER_DIR = join(__dirname, '..', 'src', 'kuery', 'grammar', 'antlr');
const GRAMMAR_FILE = 'KqlBase.g4';
// ANTLR needs the file name to match the grammar name; the committed copy is snake_case like the rest.
const COMMITTED_GRAMMAR_FILE = 'kql_base.g4';

const LICENSE_HEADER = `/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
`;

const runAntlr = () => {
  const args = ['-Dlanguage=TypeScript', '-visitor', '-no-listener', GRAMMAR_FILE];
  const [cmd, cmdArgs] = process.env.ANTLR_JAR
    ? ['java', ['-jar', process.env.ANTLR_JAR, ...args]]
    : ['antlr', args];
  const result = spawnSync(cmd, cmdArgs, { cwd: PARSER_DIR, stdio: 'inherit' });
  if (result.error?.code === 'ENOENT') {
    throw new Error('`antlr` is not on PATH. Install ANTLR 4.13.2 or set ANTLR_JAR.');
  }
  if (result.status !== 0) {
    throw new Error(`ANTLR exited with status ${result.status}`);
  }
};

(async () => {
  rmSync(PARSER_DIR, { recursive: true, force: true });
  mkdirSync(PARSER_DIR, { recursive: true });

  console.log(`Fetching ${GRAMMAR_URL}`);
  const res = await fetch(GRAMMAR_URL);
  if (!res.ok) {
    throw new Error(`Failed to fetch grammar: ${res.status} ${res.statusText}`);
  }
  writeFileSync(join(PARSER_DIR, GRAMMAR_FILE), await res.text(), 'utf8');

  runAntlr();

  // Only the TypeScript sources are needed at runtime.
  const renamed = new Map();
  for (const file of readdirSync(PARSER_DIR)) {
    if (file === GRAMMAR_FILE) continue;
    if (extname(file) !== '.ts') {
      rmSync(join(PARSER_DIR, file));
      continue;
    }
    const base = basename(file, '.ts');
    const snake = snakeCase(base);
    renameSync(join(PARSER_DIR, file), join(PARSER_DIR, `${snake}.ts`));
    renamed.set(base, snake);
  }

  for (const file of readdirSync(PARSER_DIR)) {
    if (extname(file) !== '.ts') continue;
    const path = join(PARSER_DIR, file);
    let content = readFileSync(path, 'utf8');
    for (const [oldBase, newBase] of renamed) {
      content = content.replaceAll(`./${oldBase}.js`, `./${newBase}`);
    }
    writeFileSync(path, `${LICENSE_HEADER}// @ts-nocheck\n${content}`, 'utf8');
  }
  renameSync(join(PARSER_DIR, GRAMMAR_FILE), join(PARSER_DIR, COMMITTED_GRAMMAR_FILE));
  console.log('Done.');
})().catch((err) => {
  console.error(err.message ?? err);
  process.exit(1);
});
