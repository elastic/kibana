/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { parseCatalogManifest } from './parse_catalog_manifest';

const sha256 = 'a'.repeat(64);
const contentHash = `sha256:${sha256}`;
const connector = {
  id: '.example',
  version: '1.0.0',
  definitionUrl: 'definitions/example.yaml',
  contentHash,
};
const icon = { path: 'icons/example.svg', contentHash };

describe('parseCatalogManifest', () => {
  const logger = loggingSystemMock.createLogger();
  const parse = (manifest: object, maxEntries = 10) =>
    parseCatalogManifest(JSON.stringify(manifest), { maxEntries, logger });

  beforeEach(() => jest.clearAllMocks());

  it('parses definitions and deduplicates icons by hash, ignoring unknown fields', () => {
    expect(
      parse({
        schemaVersion: 1,
        sequence: 10,
        catalogVersion: '2026.11.1',
        connectors: [{ ...connector, unknownField: true }],
        typeMetadata: { '.example': { icon }, '.other': { icon } },
      })
    ).toEqual({
      catalogVersion: '2026.11.1',
      definitions: [
        { id: '.example', version: '1.0.0', path: connector.definitionUrl, contentHash },
      ],
      assets: [{ path: icon.path, sha256 }],
      hasSkippedEntries: false,
    });
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it.each([
    ['broken JSON', '{', 'JSON'],
    ['a non-object root', '[]', 'object'],
    ['missing connectors', '{"catalogVersion":"1"}', 'connectors'],
    ['missing catalogVersion', '{"connectors":[]}', 'catalogVersion'],
    ['empty catalogVersion', '{"catalogVersion":"","connectors":[]}', 'catalogVersion'],
  ])('rejects %s', (_test, raw, message) => {
    expect(() => parseCatalogManifest(raw, { maxEntries: 10, logger })).toThrow(message);
  });

  it('counts connector rows and metadata keys before validation, and accepts the exact limit', () => {
    const manifest = {
      catalogVersion: '1',
      connectors: [connector, null],
      typeMetadata: { '.a': {} },
    };

    expect(() => parse(manifest, 2)).toThrow('entry limit');
    expect(logger.warn).not.toHaveBeenCalled();
    expect(parse(manifest, 3).definitions).toHaveLength(1);
  });

  it('warns for invalid rows and keeps valid rows when typeMetadata is absent', () => {
    const result = parse({
      catalogVersion: '1',
      connectors: [
        { ...connector, id: '.bad-version', version: '1.0' },
        { ...connector, id: '.missing-hash', contentHash: undefined },
        connector,
      ],
    });

    expect(result.definitions.map(({ id }) => id)).toEqual(['.example']);
    expect(result.assets).toEqual([]);
    expect(result.hasSkippedEntries).toBe(true);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringMatching(/\.bad-version.*\.missing-hash/)
    );
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('"major.minor.patch"'));
  });

  it('skips a row with a 2-part version and names the expected format', () => {
    const result = parse({
      catalogVersion: '1',
      connectors: [{ ...connector, id: '.two-part', version: '1.5' }, connector],
    });

    expect(result.definitions.map(({ id }) => id)).toEqual(['.example']);
    expect(result.hasSkippedEntries).toBe(true);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringMatching(/"\.two-part".*"major\.minor\.patch"/)
    );
  });

  it('accepts a 3-part version', () => {
    const result = parse({
      catalogVersion: '1',
      connectors: [{ ...connector, version: '1.5.0' }],
    });

    expect(result.definitions.map(({ version }) => version)).toEqual(['1.5.0']);
    expect(result.hasSkippedEntries).toBe(false);
  });

  it.each(['', 'https://example.com/file', '/file', 'definitions/../file', 'definitions\\file'])(
    'skips unsafe path %j in definitions and icons',
    (path) => {
      const { definitions, assets } = parse({
        catalogVersion: '1',
        connectors: [{ ...connector, definitionUrl: path }],
        typeMetadata: { '.icon-owner': { icon: { ...icon, path } } },
      });

      expect(definitions).toEqual([]);
      expect(assets).toEqual([]);
      expect(logger.warn).toHaveBeenCalledTimes(2);
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('.example'));
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('.icon-owner'));
    }
  );

  it('warns for a malformed icon hash and accepts metadata without an icon', () => {
    const result = parse({
      catalogVersion: '1',
      connectors: [],
      typeMetadata: {
        '.no-icon': {},
        '.bad-icon': { icon: { ...icon, contentHash: 'sha256:a' } },
      },
    });

    expect(result.assets).toEqual([]);
    expect(result.hasSkippedEntries).toBe(true);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('.bad-icon'));
  });
});
