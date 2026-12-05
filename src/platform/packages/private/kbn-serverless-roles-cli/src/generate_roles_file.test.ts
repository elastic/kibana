/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parse as parseYaml } from 'yaml';

import { generateRolesFile } from './generate_roles_file';

const SOURCE_CONTENTS = `viewer:
  metadata:
    _public: true
  cluster: ["monitor"]
`;

const COMMON_ROLES_CONTENTS = `admin:
  cluster: ["all"]
`;

describe('generateRolesFile', () => {
  it('points back at the controller file it was generated from', () => {
    const generated = generateRolesFile({
      source: 'security.ai_soc_engine.yaml',
      sourceContents: SOURCE_CONTENTS,
      commonRolesContents: COMMON_ROLES_CONTENTS,
    });

    expect(generated).toContain('Source: security.ai_soc_engine.yaml');
  });

  it('appends the common roles to the controller definitions', () => {
    const generated = generateRolesFile({
      source: 'elasticsearch.yaml',
      sourceContents: SOURCE_CONTENTS,
      commonRolesContents: COMMON_ROLES_CONTENTS,
    });

    expect(Object.keys(parseYaml(generated))).toEqual(['viewer', 'admin']);
  });

  it('ends with exactly one trailing newline', () => {
    const generated = generateRolesFile({
      source: 'elasticsearch.yaml',
      sourceContents: `${SOURCE_CONTENTS}\n\n`,
      commonRolesContents: COMMON_ROLES_CONTENTS,
    });

    expect(generated.endsWith('\n')).toBe(true);
    expect(generated.endsWith('\n\n')).toBe(false);
  });

  it('throws when the controller starts defining a common role', () => {
    expect(() =>
      generateRolesFile({
        source: 'elasticsearch.yaml',
        sourceContents: `${SOURCE_CONTENTS}admin:\n  cluster: ["monitor"]\n`,
        commonRolesContents: COMMON_ROLES_CONTENTS,
      })
    ).toThrow('elasticsearch.yaml now defines admin, which common_roles.yml also defines');
  });

  it('throws when the controller file is not a map of roles', () => {
    expect(() =>
      generateRolesFile({
        source: 'elasticsearch.yaml',
        sourceContents: '- viewer\n',
        commonRolesContents: COMMON_ROLES_CONTENTS,
      })
    ).toThrow('Expected elasticsearch.yaml to contain a map of role definitions');
  });
});
