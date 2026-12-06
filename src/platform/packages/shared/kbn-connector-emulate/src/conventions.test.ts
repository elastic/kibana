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
const IS_RECORD = path.join(SRC, 'openapi/schema_walk.ts');

const sourceFiles = (directory: string): string[] =>
  fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      return sourceFiles(file);
    }
    return entry.name.endsWith('.ts') ? [file] : [];
  });

describe('connector emulator conventions', () => {
  it('uses isRecord from openapi/schema_walk', () => {
    const violations = sourceFiles(SRC)
      .filter((file) => file !== IS_RECORD)
      .flatMap((file) =>
        fs
          .readFileSync(file, 'utf8')
          .split('\n')
          .flatMap((line, index) =>
            /=== 'object' && \S+ !== null && !Array\.isArray\(/.test(line)
              ? [`${path.relative(SRC, file)}:${index + 1}`]
              : []
          )
      );

    expect(violations).toEqual([]);
  });
});
