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
import { escapeRegExp } from 'lodash';
import { DOCUMENT_EXTENSIONS, SPEC_OBJECT_EXTENSIONS } from './emulator/contract/extensions';

const SRC = __dirname;
const EMULATOR = path.join(SRC, 'emulator');
const PACKAGE = path.resolve(__dirname, '..');
const SCRIPTS = path.join(PACKAGE, 'scripts');

const sourceFiles = (directory: string): string[] =>
  fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      return sourceFiles(file);
    }
    return entry.name.endsWith('.ts') ? [file] : [];
  });

const isTestCode = (file: string): boolean =>
  file.endsWith('.test.ts') || file.split(path.sep).includes('__fixtures__');

const isEmulator = (file: string): boolean => file.startsWith(`${EMULATOR}${path.sep}`);

// What connector_emulate adds to the emulator: the connectors' fixtures and recordings.
const EMULATOR_SERVE = path.join(EMULATOR, 'serve');
const isEmulatorCore = (file: string): boolean =>
  isEmulator(file) && file !== EMULATOR_SERVE && !file.startsWith(`${EMULATOR_SERVE}${path.sep}`);

// Helpers that know nothing of specs or connectors, which the emulator may use too.
const UTILS = path.join(SRC, 'utils');
const isUtil = (file: string): boolean => file.startsWith(`${UTILS}${path.sep}`);

const EMULATOR_FILES = sourceFiles(EMULATOR);
const UTILS_FILES = sourceFiles(UTILS);
const TOOLING_FILES = [
  ...sourceFiles(SRC).filter((file) => !isEmulator(file)),
  ...sourceFiles(SCRIPTS),
];
const PACKAGE_FILES = [...EMULATOR_FILES, ...TOOLING_FILES];

// The emulator serves any spec, so it leaves the connectors to the vendor API tooling.
const CONNECTOR_SPECS = /kbn-connector-specs|@kbn\/connector-specs/;

interface Convention {
  readonly rule: string;
  /** Matched against each whole file, so that it can span lines. */
  readonly pattern: RegExp;
  /** The file that defines the shared helper, relative to `src`. */
  readonly definedIn?: string;
  /** Files the rule doesn't apply to. */
  readonly exempt?: (file: string) => boolean;
}

const CONVENTIONS: readonly Convention[] = [
  {
    rule: 'use isRecord from emulator/schema/schema_walk',
    // Either order, over as many lines as the expression takes; a null check alone also counts.
    pattern:
      /typeof ([\w.$]+) ={2,3} ['"]object['"][^;{}]*?!Array\.isArray\(\1\)|!Array\.isArray\(([\w.$]+)\)[^;{}]*?typeof \2 ={2,3} ['"]object['"]|typeof ([\w.$]+) ={2,3} ['"]object['"]\s*&&\s*\3 !={1,2} null(?![^;{}]*isArray)/,
    definedIn: 'emulator/schema/schema_walk.ts',
  },
  {
    rule: 'use errorMessage from utils/error_message',
    pattern: /instanceof Error \? \w+\.message : /,
    definedIn: 'utils/error_message.ts',
  },
  {
    rule: 'use toOperationKey from emulator/contract/operation_schemas, or operationLabel',
    pattern: /\.toUpperCase\(\)\} \$\{(\w+\.)?path\}/,
    definedIn: 'emulator/contract/operation_schemas.ts',
    exempt: isTestCode,
  },
  {
    rule: 'use JSON_HEADERS from emulator/contract/json_headers',
    pattern: /['"]content-type['"]: ['"]application\/json['"]/i,
    definedIn: 'emulator/contract/json_headers.ts',
    exempt: isTestCode,
  },
  {
    rule: 'use the extension constants from emulator/contract/extensions',
    pattern: new RegExp(
      `['"](${[...DOCUMENT_EXTENSIONS, ...SPEC_OBJECT_EXTENSIONS].join('|')})['"]`
    ),
    definedIn: 'emulator/contract/extensions.ts',
    exempt: isTestCode,
  },
  {
    rule: 'use getMediaType from emulator/contract/http_fields',
    pattern: /\.split\(['"];['"]\)\[0\]/,
    definedIn: 'emulator/contract/http_fields.ts',
    exempt: isTestCode,
  },
  {
    rule: 'use getHeader from emulator/contract/http_fields',
    pattern: /Object\.(entries|keys)\(headers[^)]*\)\s*\.(find|some)\(/,
    definedIn: 'emulator/contract/http_fields.ts',
    exempt: isTestCode,
  },
  {
    rule: "use lodash's escapeRegExp",
    pattern: /const escapeRegExp\b/,
  },
  {
    rule: 'use byText from shared/common/values',
    pattern: /\(?a < b \? -1 : a > b \? 1 : 0\)?/,
    definedIn: 'shared/common/values.ts',
  },
  {
    rule: 'import from the module that defines it, as only the package index re-exports',
    pattern: /^export (type )?(\{[^}]*\}|\*( as \w+)?) from /m,
  },
  {
    rule: 'call it the emulator, not a mock',
    pattern: /(?<![.\-\w])mocks?\b|\/_mock\b|contract-mock/i,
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
  {
    rule: 'build a RejectedResponse with rejectedResponse from emulator/engine/stored_responses',
    pattern: /source: '(fixture|recording)'|\? \{\} : \{ spec(: [\w.]+)? \}/,
    definedIn: 'emulator/engine/stored_responses.ts',
    exempt: isTestCode,
  },
  {
    rule: 'use noMatchingOperation from emulator/fetch/http_messages',
    pattern: /['"]No matching operation['"]/,
    definedIn: 'emulator/fetch/http_messages.ts',
    exempt: isTestCode,
  },
  {
    rule: 'use MANIFEST, FIXTURES, OVERLAY or RECORDINGS from shared/common/vendor_api_files',
    pattern: /'(manifest\.json|fixtures\.json|overlay\.yaml)'|join\([^)]*'recordings'\)/,
    definedIn: 'shared/common/vendor_api_files.ts',
    exempt: isTestCode,
  },
];

// Each folder of the emulator may import from those of a lower rank. Folders of the same rank,
// such as two protocols, don't import from each other; protocols share what they need from the
// files directly in protocols/.
const LAYERS: Readonly<Record<string, number>> = {
  schema: 0,
  contract: 1,
  engine: 2,
  auth: 2,
  protocols: 3,
  fetch: 4,
  server: 5,
  serve: 6,
};

// Each group of src may import from its own group and those of a lower rank.
const GROUPS: Readonly<Record<string, number>> = {
  utils: 0,
  emulator: 1,
  shared: 2,
  record_connectors: 3,
  'emulator/serve': 3,
  drift_checking: 4,
  portability: 5,
};

const groupOf = (file: string): string => {
  const [top] = path.relative(SRC, file).split(path.sep);
  return top === 'emulator' && !isEmulatorCore(file) ? 'emulator/serve' : top;
};

// Static and dynamic imports, re-exports, side-effect imports and Jest's module mocks.
const RELATIVE_IMPORT =
  /(?:from |import\(|require\(|jest\.(?:mock|requireActual)\(|^import )'(\.{1,2}(?:\/[^']+)?)'/gm;

const DECLARED_EXPORT =
  /^export (?:declare )?(?:const|let|function|async function|class|abstract class|type|interface|enum) ([\w$]+)/gm;

const layerOf = (relative: string): { folder: string; rank: number } => {
  const [top, sub, ...rest] = relative.split(path.sep);
  const rank = LAYERS[top];
  if (rank === undefined) {
    throw new Error(`emulator/${top} has no layer in conventions.test.ts`);
  }
  return { folder: top === 'protocols' && rest.length > 0 ? `${top}/${sub}` : top, rank };
};

const lineAt = (source: string, offset: number): number =>
  source.slice(0, offset).split('\n').length;

describe('@kbn/connector-vendor-api-tooling conventions', () => {
  it('reads the emulator, the tooling and the scripts', () => {
    expect(EMULATOR_FILES).toContain(path.join(EMULATOR, 'fetch/create_emulator_fetch.ts'));
    expect(TOOLING_FILES).toEqual(
      expect.arrayContaining([
        path.join(SRC, 'record_connectors/record/update_vendor_api.ts'),
        path.join(SCRIPTS, 'connector_vendor_api.ts'),
      ])
    );
    expect(TOOLING_FILES.filter(isEmulator)).toEqual([]);
  });

  it.each(CONVENTIONS.map((convention) => [convention.rule, convention] as const))(
    '%s',
    (rule, { pattern, definedIn, exempt }) => {
      const helper = definedIn === undefined ? undefined : path.join(SRC, definedIn);
      const everywhere = new RegExp(pattern.source, `${pattern.flags}g`);
      const violations = PACKAGE_FILES.filter(
        (file) => file !== __filename && file !== helper && !exempt?.(file)
      ).flatMap((file) => {
        const source = fs.readFileSync(file, 'utf8');
        return [...source.matchAll(everywhere)].map(
          ({ index }) => `${path.relative(PACKAGE, file)}:${lineAt(source, index)}`
        );
      });

      expect(violations).toEqual([]);
    }
  );

  it('imports neither the connectors nor the tooling into the emulator or utils', () => {
    const violations = [...EMULATOR_FILES.filter(isEmulatorCore), ...UTILS_FILES].flatMap(
      (file) => {
        const source = fs.readFileSync(file, 'utf8');
        return [
          ...[...source.matchAll(new RegExp(CONNECTOR_SPECS.source, 'g'))].map(
            ({ index }) =>
              `${path.relative(SRC, file)}:${lineAt(source, index)} names the connectors`
          ),
          ...[...source.matchAll(RELATIVE_IMPORT)]
            .filter(([, specifier]) => {
              const target = path.join(path.dirname(file), specifier);
              return !isEmulatorCore(target) && !isUtil(target);
            })
            .map(
              ([, specifier]) => `${path.relative(SRC, file)} imports the tooling's ${specifier}`
            ),
        ];
      }
    );

    expect(violations).toEqual([]);
  });

  it('imports only from its own emulator folder and the layers below it', () => {
    const violations = EMULATOR_FILES.filter(
      (file) => !isTestCode(file) && path.dirname(file) !== EMULATOR
    ).flatMap((file) => {
      const from = layerOf(path.relative(EMULATOR, file));
      const source = fs.readFileSync(file, 'utf8');
      return [...source.matchAll(RELATIVE_IMPORT)].flatMap(([, specifier]) => {
        const target = path.join(path.dirname(file), specifier);
        if (!isEmulator(target)) {
          return [];
        }
        const to = layerOf(path.relative(EMULATOR, target));
        const allowed =
          to.folder === from.folder ||
          to.rank < from.rank ||
          (to.folder === 'protocols' && from.folder.startsWith('protocols/'));
        return allowed ? [] : [`${path.relative(EMULATOR, file)} imports ${specifier}`];
      });
    });

    expect(violations).toEqual([]);
  });

  it('imports only from its own group of src and the groups below it', () => {
    const grouped = PACKAGE_FILES.filter(
      (file) =>
        !isTestCode(file) && file.startsWith(`${SRC}${path.sep}`) && path.dirname(file) !== SRC
    );
    const violations = grouped.flatMap((file) => {
      const from = groupOf(file);
      const rank = GROUPS[from];
      if (rank === undefined) {
        return [`${path.relative(SRC, file)} is in no group of conventions.test.ts`];
      }
      return [...fs.readFileSync(file, 'utf8').matchAll(RELATIVE_IMPORT)].flatMap(
        ([, specifier]) => {
          const target = path.join(path.dirname(file), specifier);
          const to = groupOf(target);
          const allowed = to === from || (GROUPS[to] ?? Infinity) < rank;
          return allowed ? [] : [`${path.relative(SRC, file)} imports ${specifier}`];
        }
      );
    });

    expect(violations).toEqual([]);
  });

  it('exports from the emulator and utils only what another file uses', () => {
    // The package's index, the vendor API tooling and its scripts use the emulator's exports too.
    const files = [...PACKAGE_FILES, path.join(PACKAGE, 'index.ts')];
    const sources = new Map(files.map((file) => [file, fs.readFileSync(file, 'utf8')]));
    const violations = [...EMULATOR_FILES, ...UTILS_FILES]
      .filter((file) => !isTestCode(file) && path.dirname(file) !== EMULATOR)
      .flatMap((file) =>
        [...(sources.get(file) ?? '').matchAll(DECLARED_EXPORT)].flatMap(({ 1: name, index }) => {
          const word = new RegExp(`\\b${escapeRegExp(name)}\\b`);
          const used = files.some((other) => other !== file && word.test(sources.get(other) ?? ''));
          return used
            ? []
            : [`${path.relative(SRC, file)}:${lineAt(sources.get(file) ?? '', index)} ${name}`];
        })
      );

    expect(violations).toEqual([]);
  });

  it('keeps in __fixtures__ what only tests import', () => {
    const importers = new Map<string, string[]>();
    for (const file of [...PACKAGE_FILES, path.join(PACKAGE, 'index.ts')]) {
      for (const [, specifier] of fs.readFileSync(file, 'utf8').matchAll(RELATIVE_IMPORT)) {
        const target = path.join(path.dirname(file), specifier);
        const resolved = [`${target}.ts`, path.join(target, 'index.ts')].find(fs.existsSync);
        if (resolved !== undefined) {
          importers.set(resolved, [...(importers.get(resolved) ?? []), file]);
        }
      }
    }
    // The scripts are run, not imported.
    const violations = PACKAGE_FILES.filter(
      (file) => !isTestCode(file) && file.startsWith(`${SRC}${path.sep}`)
    )
      .filter((file) => (importers.get(file) ?? []).every(isTestCode))
      .map((file) => path.relative(SRC, file));

    expect(violations).toEqual([]);
  });

  // kbn-connector-specs can't import this package (it would be a cycle), so its auth network test
  // keeps a copy of the helper that builds sample auth secrets.
  it('keeps the specs copy of the sample auth secrets identical', () => {
    const read = (...parts: string[]) => fs.readFileSync(path.join(...parts), 'utf8');

    expect(
      read(PACKAGE, '..', 'kbn-connector-specs', 'src', 'test', 'sample_auth_secrets.ts')
    ).toBe(read(SRC, 'record_connectors', 'contract', 'sample_auth_secrets.ts'));
  });
});
