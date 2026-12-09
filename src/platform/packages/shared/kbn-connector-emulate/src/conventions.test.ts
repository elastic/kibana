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
import { DOCUMENT_EXTENSIONS, SPEC_OBJECT_EXTENSIONS } from './contract/extensions';

const SRC = __dirname;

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

const EXTENSION_LITERAL = new RegExp(
  `['"](${[...DOCUMENT_EXTENSIONS, ...SPEC_OBJECT_EXTENSIONS].join('|')})['"]`
);

interface Convention {
  readonly rule: string;
  /** Matched against each whole file, so that it can span lines. */
  readonly pattern: RegExp;
  /** Files the rule doesn't apply to. */
  readonly exempt?: (file: string) => boolean;
}

const CONVENTIONS: readonly Convention[] = [
  {
    rule: 'use isRecord from schema/schema_walk',
    // Either order, over as many lines as the expression takes; a null check alone also counts.
    pattern:
      /typeof ([\w.$]+) ={2,3} ['"]object['"][^;{}]*?!Array\.isArray\(\1\)|!Array\.isArray\(([\w.$]+)\)[^;{}]*?typeof \2 ={2,3} ['"]object['"]|typeof ([\w.$]+) ={2,3} ['"]object['"]\s*&&\s*\3 !={1,2} null(?![^;{}]*isArray)/,
    exempt: (file) => file === path.join(SRC, 'schema/schema_walk.ts'),
  },
  {
    rule: 'import from the module that defines it, as only an index re-exports',
    pattern: /^export (type )?(\{[^}]*\}|\*( as \w+)?) from /m,
    exempt: (file) => path.basename(file) === 'index.ts',
  },
  {
    rule: 'use JSON_HEADERS from contract/json_headers',
    pattern: /['"]content-type['"]: ['"]application\/json['"]/i,
    exempt: (file) => file === path.join(SRC, 'contract/json_headers.ts') || isTestCode(file),
  },
  {
    rule: 'use the extension constants from contract/extensions',
    pattern: EXTENSION_LITERAL,
    exempt: (file) => file === path.join(SRC, 'contract/extensions.ts') || isTestCode(file),
  },
  {
    rule: 'build a RejectedResponse with rejectedResponse from engine/stored_responses',
    pattern: /source: '(fixture|recording)'|\? \{\} : \{ spec(: [\w.]+)? \}/,
    exempt: (file) => file === path.join(SRC, 'engine/stored_responses.ts') || isTestCode(file),
  },
  {
    rule: 'depend on nothing in kbn-connector-specs, which depends on the emulator',
    pattern: /kbn-connector-specs/,
  },
  {
    rule: 'call it the emulator, not a mock',
    pattern: /(?<![.\-\w])mocks?\b|\/_mock\b|contract-mock/i,
  },
  {
    rule: 'use getMediaType from contract/http_fields',
    pattern: /\.split\(['"];['"]\)\[0\]/,
    exempt: (file) => file === path.join(SRC, 'contract/http_fields.ts') || isTestCode(file),
  },
  {
    rule: 'use getHeader from contract/http_fields',
    pattern: /Object\.(entries|keys)\(headers[^)]*\)\s*\.(find|some)\(/,
    exempt: (file) => file === path.join(SRC, 'contract/http_fields.ts') || isTestCode(file),
  },
  {
    rule: "use lodash's escapeRegExp",
    pattern: /const escapeRegExp\b/,
  },
  {
    rule: 'use noMatchingOperation from fetch/http_messages',
    pattern: /['"]No matching operation['"]/,
    exempt: (file) => file === path.join(SRC, 'fetch/http_messages.ts') || isTestCode(file),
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

// Each folder of src may import from those of a lower rank. Folders of the same rank, such as
// two protocols, don't import from each other; protocols share what they need from the files
// directly in protocols/.
const LAYERS: Readonly<Record<string, number>> = {
  schema: 0,
  contract: 1,
  engine: 2,
  auth: 2,
  protocols: 3,
  fetch: 4,
  server: 5,
};

// Static and dynamic imports, re-exports, side-effect imports and Jest's module mocks.
const RELATIVE_IMPORT =
  /(?:from |import\(|require\(|jest\.(?:mock|requireActual)\(|^import )'(\.{1,2}\/[^']+)'/gm;

const DECLARED_EXPORT =
  /^export (?:declare )?(?:const|let|function|async function|class|abstract class|type|interface|enum) ([\w$]+)/gm;

const layerOf = (relative: string): { folder: string; rank: number } => {
  const [top, sub, ...rest] = relative.split(path.sep);
  const rank = LAYERS[top];
  if (rank === undefined) {
    throw new Error(`src/${top} has no layer in conventions.test.ts`);
  }
  return { folder: top === 'protocols' && rest.length > 0 ? `${top}/${sub}` : top, rank };
};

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

  it('imports only from its own folder and the layers below it', () => {
    const violations = sourceFiles(SRC)
      .filter((file) => !isTestCode(file) && path.dirname(file) !== SRC)
      .flatMap((file) => {
        const from = layerOf(path.relative(SRC, file));
        const source = fs.readFileSync(file, 'utf8');
        return [...source.matchAll(RELATIVE_IMPORT)].flatMap(([, specifier]) => {
          const to = layerOf(path.relative(SRC, path.join(path.dirname(file), specifier)));
          const allowed =
            to.folder === from.folder ||
            to.rank < from.rank ||
            (to.folder === 'protocols' && from.folder.startsWith('protocols/'));
          return allowed ? [] : [`${path.relative(SRC, file)} imports ${specifier}`];
        });
      });

    expect(violations).toEqual([]);
  });

  it('exports only what another file uses', () => {
    const files = [...sourceFiles(SRC), path.join(SRC, '../index.ts')];
    const sources = new Map(files.map((file) => [file, fs.readFileSync(file, 'utf8')]));
    const violations = files
      .filter((file) => !isTestCode(file) && path.dirname(file) !== path.dirname(SRC))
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
});
