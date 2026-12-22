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
const IS_RECORD = path.join(SRC, 'lib/is_record.ts');

const sourceFiles = (directory: string): string[] =>
  fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      return sourceFiles(file);
    }
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [file] : [];
  });

// Either order, with or without a null check, over as many lines as the expression takes.
const RECORD_CHECK =
  /typeof ([\w.$]+) ={2,3} ['"]object['"][^;{}]*?!Array\.isArray\(\1\)|!Array\.isArray\(([\w.$]+)\)[^;{}]*?typeof \2 ={2,3} ['"]object['"]/g;

const lineAt = (source: string, offset: number): number =>
  source.slice(0, offset).split('\n').length;

describe('connector specs conventions', () => {
  it('use isRecord from lib/is_record', () => {
    const violations = sourceFiles(SRC)
      .filter((file) => file !== IS_RECORD)
      .flatMap((file) => {
        const source = fs.readFileSync(file, 'utf8');
        return [...source.matchAll(RECORD_CHECK)].map(
          ({ index }) => `${path.relative(SRC, file)}:${lineAt(source, index)}`
        );
      });

    expect(violations).toEqual([]);
  });
});
