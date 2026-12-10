/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import fs from 'fs';
import path from 'path';

const SRC = __dirname;

const sourceFiles = (directory: string): string[] =>
  fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      return sourceFiles(file);
    }
    return entry.name.endsWith('.ts') ? [file] : [];
  });

interface Convention {
  readonly rule: string;
  /** Matched against each whole file, so that it can span lines. */
  readonly pattern: RegExp;
  /** Files the rule doesn't apply to. */
  readonly exempt?: (file: string) => boolean;
}

const CONVENTIONS: readonly Convention[] = [
  {
    rule: 'use isRecord from openapi/schema_walk',
    // Either order, with or without a null check, over as many lines as the expression takes.
    pattern:
      /typeof ([\w.$]+) ={2,3} ['"]object['"][^;{}]*?!Array\.isArray\(\1\)|!Array\.isArray\(([\w.$]+)\)[^;{}]*?typeof \2 ={2,3} ['"]object['"]/,
    exempt: (file) => file === path.join(SRC, 'openapi/schema_walk.ts'),
  },
  {
    rule: 'import from the module that defines it, as only an index re-exports',
    pattern: /^export (type )?(\{[^}]*\}|\*( as \w+)?) from /m,
    exempt: (file) => path.basename(file) === 'index.ts',
  },
  {
    rule: 'keep a doc comment next to what it documents',
    pattern: /^[ \t]+\/\*\*((?!\*\/)[\s\S])*\*\/[ \t]*\n[ \t]*\n/m,
  },
];

const lineAt = (source: string, offset: number): number =>
  source.slice(0, offset).split('\n').length;

describe('connector emulator conventions', () => {
  it.each(CONVENTIONS.map((convention) => [convention.rule, convention] as const))(
    '%s',
    (rule, { pattern, exempt }) => {
      const everywhere = new RegExp(pattern.source, `${pattern.flags}g`);
      const violations = sourceFiles(SRC)
        .filter((file) => file !== __filename && !exempt?.(file))
        .flatMap((file) => {
          const source = fs.readFileSync(file, 'utf8');
          return [...source.matchAll(everywhere)].map(
            ({ index }) => `${path.relative(SRC, file)}:${lineAt(source, index)}`
          );
        });

      expect(violations).toEqual([]);
    }
  );
});
