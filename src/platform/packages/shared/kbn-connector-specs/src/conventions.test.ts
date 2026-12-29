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
import { endpointsFileSchema } from './endpoints/endpoints_file';

const SRC = __dirname;
const SPECS = path.join(SRC, 'specs');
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

  describe('endpoints.json', () => {
    // Connectors that still keep their hosts in code. Migrating one means deleting its line here:
    // the list may only shrink.
    const NOT_MIGRATED: readonly string[] = fs
      .readFileSync(path.join(SRC, 'endpoints/not_migrated.txt'), 'utf8')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '' && !line.startsWith('#'));

    // A connector directory holds its own .ts files. A directory with none (atlassian) only groups
    // connectors, so look inside it. Names are paths below specs/, such as atlassian/jira-cloud.
    const hasOwnSource = (directory: string): boolean =>
      fs
        .readdirSync(directory, { withFileTypes: true })
        .some((entry) => entry.name.endsWith('.ts'));
    const connectorsIn = (directory: string): string[] =>
      fs
        .readdirSync(directory, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .flatMap(({ name }) => {
          const child = path.join(directory, name);
          return hasOwnSource(child) ? [path.relative(SPECS, child)] : connectorsIn(child);
        });
    const connectors = connectorsIn(SPECS).sort();
    const fileOf = (connector: string): string => path.join(SPECS, connector, 'endpoints.json');
    const migrated = connectors.filter((connector) => fs.existsSync(fileOf(connector)));

    // A URL with a host, or a bare host under a common public suffix, inside a string literal.
    const HOST_LITERAL =
      /(['"`])(?:https?:\/\/[^\s'"`]+|[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|eu|us|it|in|ca|ae|uk|au|ksa|cloud|app|dev)(?::\d+)?(?:\/[^\s'"`]*)?)\1/g;
    // What is not a host the connector calls: OAuth scopes and audiences, Kubernetes API groups,
    // documentation links and placeholders.
    const EXEMPT_LITERAL: readonly RegExp[] = [
      /\/auth\//,
      /\/\.default\b/,
      /^https?:\/\/(?:www\.)?(?:docs?|developer|developers|support|help)\./,
      /^https?:\/\/(?:www\.)?elastic\.co\/docs\b/,
      /^https:\/\/jina\.ai\/reader$/,
      /\bexample\.(?:com|org|net)\b/,
      /\.example\b/,
      // OAuth scope that looks like a host.
      /^https:\/\/mail\.google\.com\/$/,
      // Google service and metric identifiers (no scheme), such as monitoring.googleapis.com/kubernetes.
      /^[a-z0-9-]+\.googleapis\.com\//,
      /\.k8s\.io\b/,
      /\{/,
    ];

    it('lists only connectors that exist and have no endpoints.json yet', () => {
      expect(NOT_MIGRATED.filter((name) => !connectors.includes(name))).toEqual([]);
      expect(NOT_MIGRATED.filter((name) => migrated.includes(name))).toEqual([]);
    });

    it('exists for every connector that is not listed as not migrated', () => {
      expect(
        connectors.filter((name) => !migrated.includes(name) && !NOT_MIGRATED.includes(name))
      ).toEqual([]);
    });

    it.each(migrated)('is valid for %s', (connector) => {
      const result = endpointsFileSchema.safeParse(
        JSON.parse(fs.readFileSync(fileOf(connector), 'utf8'))
      );
      expect(result.success ? [] : result.error.issues.map(({ message }) => message)).toEqual([]);
    });

    const hostLiteralsIn = (directory: string): string[] =>
      sourceFiles(directory)
        .filter((file) => !/test_helpers?(?:\.ts|\/.*)$/.test(file))
        .flatMap((file) => {
          const source = fs.readFileSync(file, 'utf8');
          return [...source.matchAll(HOST_LITERAL)]
            .filter(([literal]) => {
              const unquoted = literal.slice(1, -1);
              return !EXEMPT_LITERAL.some((exempt) => exempt.test(unquoted));
            })
            .filter(({ index }) => {
              // Skip comments, doc blocks and form placeholders.
              const line = source.slice(source.lastIndexOf('\n', index) + 1, index).trimStart();
              return !/^(\/\/|\*|\/\*|placeholder:)/.test(line);
            })
            .map(
              ({ 0: literal, index }) =>
                `${path.relative(SRC, file)}:${lineAt(source, index)} ${literal}`
            );
        });

    it.each(migrated)('is the only place %s names its hosts', (connector) => {
      expect(hostLiteralsIn(path.join(SPECS, connector))).toEqual([]);
    });

    it('is the only place auth types name their hosts', () => {
      // They take their URLs from the shared sets in auth_types/endpoints.
      expect(hostLiteralsIn(path.join(SRC, 'auth_types'))).toEqual([]);
    });
  });
});
