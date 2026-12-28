/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Fs from 'fs';
import Os from 'os';
import Path from 'path';
import { countEnzymeImports } from './count_enzyme_imports';

const enzymeModule = 'enzyme';

describe('countEnzymeImports', () => {
  let tmpDir: string;

  const writeFile = (name: string, content: string) => {
    const path = Path.join(tmpDir, name);
    Fs.writeFileSync(path, content);
    return path;
  };

  beforeEach(() => {
    tmpDir = Fs.mkdtempSync(Path.join(Os.tmpdir(), 'count-enzyme-imports-'));
  });

  afterEach(() => {
    Fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('number of "enzyme" imports in this file', async () => {
    const { enzymeImportCount } = await countEnzymeImports([Path.resolve(__dirname, __filename)]);
    expect(enzymeImportCount).toBe(0);
  });

  test('counts "enzyme" imports and requires across files', async () => {
    const paths = [
      writeFile(
        'named_import.test.tsx',
        `import React from 'react';\nimport { mount, shallow } from '${enzymeModule}';\n`
      ),
      writeFile('type_import.test.ts', `import type { ReactWrapper } from "${enzymeModule}";\n`),
      writeFile('require.test.js', `const { shallow } = require('${enzymeModule}');\n`),
      writeFile('rtl.test.tsx', `import { render } from '@testing-library/react';\n`),
    ];

    const { enzymeImportCount } = await countEnzymeImports(paths);
    expect(enzymeImportCount).toBe(3);
  });
});
