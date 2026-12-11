/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Fs from 'fs';
import Path from 'path';
import { REPO_ROOT } from '@kbn/repo-info';

// Agent instructions rot silently when the files they point at move. Every repo path named in the
// root AGENTS.md or a root skill must exist, so a rename fails CI instead of misleading agents.

const ROOT_DIRS = [
  '.agents',
  '.buildkite',
  '.github',
  '.oxlint',
  'docs',
  'examples',
  'oas_docs',
  'packages',
  'scripts',
  'src',
  'test',
  'x-pack',
] as const;

const PATH_IN_BACKTICKS = new RegExp(
  '`((?:' + ROOT_DIRS.map((dir) => dir.replace('.', '\\.')).join('|') + ')/[^`\\s]*)`',
  'g'
);
const RELATIVE_LINK = /\]\((\.{1,2}\/[^)\s#]+)(?:#[^)]*)?\)/g;
// Placeholders, globs, and line anchors are references to a pattern, not to one file.
const NOT_A_LITERAL_PATH = /[<>*{}$|]|\.\.\.|\/\/|^[^/]+\/$/;

const listDocs = (dir: string): string[] =>
  Fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = Path.join(dir, entry.name);
    if (entry.isDirectory()) return listDocs(full);
    return entry.name.endsWith('.md') ? [full] : [];
  });

const EXTENSIONS = ['', '.js', '.mjs', '.ts', '.md'] as const;
// `src/`, `test/` and `docs/` also start package-relative paths (e.g. a plugin's `src/index.ts`).
// Treat those as repo paths only when their second segment exists at the repo root.
const AMBIGUOUS_ROOTS = new Set(['src', 'test', 'docs']);

const normalize = (ref: string): string =>
  ref
    .replace(/#.*$/, '')
    .replace(/:\d+(-\d+)?$/, '')
    .replace(/[.,;]$/, '');

const exists = (candidate: string): boolean =>
  EXTENSIONS.some((ext) => Fs.existsSync(candidate + ext));

const isRepoPath = (path: string): boolean => {
  const [first, second] = path.split('/');
  return (
    !AMBIGUOUS_ROOTS.has(first) || (!!second && Fs.existsSync(Path.join(REPO_ROOT, first, second)))
  );
};

/** Returns paths referenced by an agent doc that resolve neither from the repo root nor from the doc or its skill folder. */
const findMissingPaths = (docPath: string, text: string): string[] => {
  const skillDir = Path.join(
    REPO_ROOT,
    Path.relative(REPO_ROOT, docPath).split(Path.sep).slice(0, 3).join(Path.sep)
  );
  const bases = [REPO_ROOT, Path.dirname(docPath), skillDir];
  const missing = new Set<string>();
  const check = (ref: string, fromDocOnly: boolean) => {
    const path = normalize(ref);
    if (!path || NOT_A_LITERAL_PATH.test(path)) return;
    if (!fromDocOnly && !isRepoPath(path)) return;
    const candidates = fromDocOnly
      ? [Path.resolve(Path.dirname(docPath), path)]
      : bases.map((base) => Path.join(base, path));
    if (!candidates.some(exists)) missing.add(path);
  };
  for (const [, ref] of text.matchAll(PATH_IN_BACKTICKS)) check(ref, false);
  for (const [, ref] of text.matchAll(RELATIVE_LINK)) check(ref, true);
  return [...missing];
};

describe('agent instruction file references', () => {
  it('flags dead repo paths and ignores package-relative paths, placeholders, and anchors', () => {
    const doc = Path.join(REPO_ROOT, '.agents', 'skills', 'example', 'SKILL.md');
    const text = [
      '`x-pack/platform/plugins/shared/does_not_exist/index.ts`',
      '`scripts/type_check`',
      '`src/evaluate.ts`',
      '`x-pack/<plugin>/server`',
      '`docs/extend/contributing/ci-and-build/ci.md#limits`',
      '[missing](./references/missing.md)',
    ].join('\n');
    expect(findMissingPaths(doc, text)).toEqual([
      'x-pack/platform/plugins/shared/does_not_exist/index.ts',
      './references/missing.md',
    ]);
  });

  const docs = [
    Path.join(REPO_ROOT, 'AGENTS.md'),
    ...listDocs(Path.join(REPO_ROOT, '.agents', 'skills')),
  ];

  it.each(docs.map((doc) => [Path.relative(REPO_ROOT, doc), doc]))(
    '%s only names paths that exist',
    (_relative, doc) => {
      expect(findMissingPaths(doc, Fs.readFileSync(doc, 'utf8'))).toEqual([]);
    }
  );
});
