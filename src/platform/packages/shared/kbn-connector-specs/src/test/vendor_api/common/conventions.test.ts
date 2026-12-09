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
import { DOCUMENT_EXTENSIONS, SPEC_OBJECT_EXTENSIONS } from '@kbn/connector-emulate';

const SRC = path.resolve(__dirname, '../../..');
const VENDOR_API = path.resolve(__dirname, '..');
const SCRIPTS = path.resolve(__dirname, '../../../../scripts');

const sourceFiles = (directory: string): string[] =>
  fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      return sourceFiles(file);
    }
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [file] : [];
  });

interface Convention {
  readonly rule: string;
  /** Matched against each whole file, so that it can span lines. */
  readonly pattern: RegExp;
  /** The file that defines the shared helper, relative to `vendor_api`. */
  readonly definedIn?: string;
  /** Whether connector specs and other package code must use the helper too. */
  readonly packageWide?: boolean;
  /** Files the rule doesn't apply to. */
  readonly exempt?: (file: string) => boolean;
}

const CONVENTIONS: readonly Convention[] = [
  {
    rule: 'use isRecord',
    // Either order, with or without a null check, over as many lines as the expression takes.
    pattern:
      /typeof ([\w.$]+) ={2,3} ['"]object['"][^;{}]*?!Array\.isArray\(\1\)|!Array\.isArray\(([\w.$]+)\)[^;{}]*?typeof \2 ={2,3} ['"]object['"]/,
    definedIn: '../../lib/is_record.ts',
    packageWide: true,
  },
  {
    rule: 'use isRecord rather than a bare null check',
    pattern: /typeof ([\w.$]+) ={2,3} ['"]object['"]\s*&&\s*\1 !={1,2} null(?![^;{}]*isArray)/,
  },
  {
    rule: 'use errorMessage',
    pattern: /instanceof Error \? \w+\.message : String\(/,
    definedIn: 'common/values.ts',
  },
  {
    rule: 'use byText',
    pattern: /\(?a < b \? -1 : a > b \? 1 : 0\)?/,
    definedIn: 'common/values.ts',
  },
  {
    rule: 'use operationLabel',
    pattern: /\.toUpperCase\(\)\} \$\{/,
    definedIn: 'common/matched_operation.ts',
  },
  {
    rule: 'use MANIFEST, FIXTURES or OVERLAY',
    pattern: /'(manifest\.json|fixtures\.json|overlay\.yaml)'/,
    definedIn: 'common/vendor_api_files.ts',
  },
  {
    rule: 'use the extension constants from @kbn/connector-emulate',
    pattern: new RegExp(
      `['"](${[...DOCUMENT_EXTENSIONS, ...SPEC_OBJECT_EXTENSIONS].join('|')})['"]`
    ),
  },
  {
    rule: 'call it the emulator, not a mock',
    pattern: /(?<![.\-\w])mocks?\b|\/_mock\b|contract-mock/i,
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
  {
    rule: 'give a declaration one doc comment',
    pattern: /\*\/[ \t]*\n[ \t]*\/\*\*/,
  },
  {
    rule: 'keep a comment next to what it explains',
    pattern: /^[ \t]*\/\/[^\n]*\n[ \t]*\n/m,
  },
];

const lineAt = (source: string, offset: number): number =>
  source.slice(0, offset).split('\n').length;

describe('vendor API tooling conventions', () => {
  const files = [...sourceFiles(VENDOR_API), ...sourceFiles(SCRIPTS)];
  const packageFiles = [...sourceFiles(SRC), ...sourceFiles(SCRIPTS)];

  it('reads the tooling and its scripts', () => {
    expect(files).toEqual(
      expect.arrayContaining([
        path.join(VENDOR_API, 'record/update_vendor_api.ts'),
        path.join(SCRIPTS, 'connector_vendor_api.ts'),
      ])
    );
    expect(packageFiles).toEqual(expect.arrayContaining([path.join(SRC, 'specs/slack/events.ts')]));
  });

  it.each(CONVENTIONS.map((convention) => [convention.rule, convention] as const))(
    '%s',
    (rule, { pattern, definedIn, packageWide, exempt }) => {
      const helper = definedIn === undefined ? undefined : path.join(VENDOR_API, definedIn);
      const everywhere = new RegExp(pattern.source, `${pattern.flags}g`);
      const violations = (packageWide ? packageFiles : files)
        .filter((file) => file !== helper && !exempt?.(file))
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
