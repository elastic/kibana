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
  readonly pattern: RegExp;
  /** The file that defines the shared helper, relative to `vendor_api`. */
  readonly definedIn: string;
  /** Whether connector specs and other package code must use the helper too. */
  readonly packageWide?: boolean;
}

const CONVENTIONS: readonly Convention[] = [
  {
    rule: 'use isRecord',
    pattern: /=== 'object' && \w+ !== null && !Array\.isArray\(/,
    definedIn: '../../lib/is_record.ts',
    packageWide: true,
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
];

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
    (rule, { pattern, definedIn, packageWide }) => {
      const helper = path.join(VENDOR_API, definedIn);
      const violations = (packageWide ? packageFiles : files)
        .filter((file) => file !== helper)
        .flatMap((file) =>
          fs
            .readFileSync(file, 'utf8')
            .split('\n')
            .flatMap((line, index) =>
              pattern.test(line) ? [`${path.relative(SRC, file)}:${index + 1}`] : []
            )
        );

      expect(violations).toEqual([]);
    }
  );
});
