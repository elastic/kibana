/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'fs';
import { join, relative } from 'path';
import { REPO_ROOT } from '@kbn/repo-info';
import { convertSmithy } from './convert_smithy';
import { isSmithyModel } from './smithy_model';

// The emulator serves AWS protocols from OpenAPI documents, so its tests of them run against
// committed conversions of their Smithy models, which this test keeps in step with the converter.
const FIXTURES = join(__dirname, '../../../emulator/protocols/aws_json/__fixtures__');
const UPDATE = process.env.UPDATE_EMULATOR_FIXTURES === 'true';

const smithyFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? smithyFiles(join(dir, entry.name))
      : entry.name.endsWith('.smithy.json')
        ? [join(dir, entry.name)]
        : []
  );

const convert = (file: string): string => {
  const model: unknown = JSON.parse(readFileSync(file, 'utf8'));
  if (!isSmithyModel(model)) {
    throw new Error(`${file} is not a Smithy model`);
  }
  return `${JSON.stringify(convertSmithy(model), null, 2)}\n`;
};

describe("the emulator's conversions of its AWS test models", () => {
  it.each(smithyFiles(FIXTURES).map((file) => [relative(FIXTURES, file), file]))(
    '%s is converted as committed',
    (_, file) => {
      const openApiFile = file.replace(/\.smithy\.json$/, '.openapi.json');
      const converted = convert(file);
      if (UPDATE) {
        writeFileSync(openApiFile, converted);
      }

      expect({
        file: relative(REPO_ROOT, openApiFile),
        upToDate: existsSync(openApiFile) && readFileSync(openApiFile, 'utf8') === converted,
        update: `UPDATE_EMULATOR_FIXTURES=true node scripts/jest ${relative(REPO_ROOT, __filename)}`,
      }).toEqual(expect.objectContaining({ upToDate: true }));
    }
  );
});
