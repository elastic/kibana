/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  getArtifactName,
  parseArtifactName,
  DEFAULT_ELSER,
  getSecurityLabsArtifactName,
  parseSecurityLabsArtifactName,
} from './artifact';

describe('getArtifactName', () => {
  it('builds the name based on the provided product name and version', () => {
    expect(
      getArtifactName({
        productName: 'kibana',
        productVersion: '8.16',
      })
    ).toEqual('kb-product-doc-kibana-8.16.zip');
  });

  it('excludes the extension when excludeExtension is true', () => {
    expect(
      getArtifactName({
        productName: 'elasticsearch',
        productVersion: '8.17',
        excludeExtension: true,
      })
    ).toEqual('kb-product-doc-elasticsearch-8.17');
  });

  it('generates a lowercase name', () => {
    expect(
      getArtifactName({
        // @ts-expect-error testing
        productName: 'ElasticSearch',
        productVersion: '8.17',
        excludeExtension: true,
      })
    ).toEqual('kb-product-doc-elasticsearch-8.17');
  });
  it('generates a name with inference id when inference_id is not the ELSER default', () => {
    expect(
      getArtifactName({
        productName: 'kibana',
        productVersion: '8.16',
        inferenceId: '.multilingual-e5-small-elasticsearch',
      })
    ).toEqual('kb-product-doc-kibana-8.16--.multilingual-e5-small-elasticsearch.zip');
    expect(
      getArtifactName({
        productName: 'kibana',
        productVersion: '8.16',
        inferenceId: '.multilingual-e5-small-elasticsearch',
        excludeExtension: true,
      })
    ).toEqual('kb-product-doc-kibana-8.16--.multilingual-e5-small-elasticsearch');
  });
  it('generates a name with inference id when inference_id is the ELSER default', () => {
    expect(
      getArtifactName({
        productName: 'kibana',
        productVersion: '8.16',
        inferenceId: DEFAULT_ELSER,
      })
    ).toEqual('kb-product-doc-kibana-8.16.zip');
  });
  it('generates a name with inference id for latest', () => {
    expect(
      getArtifactName({
        productName: 'kibana',
        productVersion: 'latest',
        inferenceId: DEFAULT_ELSER,
      })
    ).toEqual('kb-product-doc-kibana-latest.zip');
    expect(
      getArtifactName({
        productName: 'security',
        productVersion: 'latest',
        inferenceId: DEFAULT_ELSER,
      })
    ).toEqual('kb-product-doc-security-latest.zip');
  });
});

describe('parseArtifactName', () => {
  it('parses an artifact name with extension', () => {
    expect(parseArtifactName('kb-product-doc-kibana-8.16.zip')).toEqual({
      productName: 'kibana',
      productVersion: '8.16',
    });
  });

  it('parses an artifact name without extension', () => {
    expect(parseArtifactName('kb-product-doc-security-8.17')).toEqual({
      productName: 'security',
      productVersion: '8.17',
    });
  });
  it('parses an artifact name latest', () => {
    expect(parseArtifactName('kb-product-doc-kibana-latest')).toEqual({
      productName: 'kibana',
      productVersion: 'latest',
    });

    expect(parseArtifactName('kb-product-doc-security-latest')).toEqual({
      productName: 'security',
      productVersion: 'latest',
    });
  });

  it('returns undefined if the provided string does not match the artifact name pattern', () => {
    expect(parseArtifactName('some-wrong-name')).toEqual(undefined);
  });

  it('returns undefined if the provided string is not strictly lowercase', () => {
    expect(parseArtifactName('kb-product-doc-Security-8.17')).toEqual(undefined);
  });
  it('parses an artifact name with inference id and extension', () => {
    expect(
      parseArtifactName('kb-product-doc-kibana-8.16--.multilingual-e5-small-elasticsearch.zip')
    ).toEqual({
      productName: 'kibana',
      productVersion: '8.16',
      inferenceId: '.multilingual-e5-small-elasticsearch',
    });
  });
  it('parses an artifact name with inference id when it is not the default', () => {
    expect(
      parseArtifactName('kb-product-doc-kibana-8.16--.multilingual-e5-small-elasticsearch')
    ).toEqual({
      productName: 'kibana',
      productVersion: '8.16',
      inferenceId: '.multilingual-e5-small-elasticsearch',
    });
  });
});

describe('Security Labs artifact names', () => {
  it('builds plaintext and encrypted names', () => {
    expect(getSecurityLabsArtifactName({ version: '2026.12.04' })).toEqual(
      'security-labs-2026.12.04.zip'
    );
    expect(getSecurityLabsArtifactName({ version: '2026.12.04', encrypted: true })).toEqual(
      'security-labs-encrypted-2026.12.04.zip'
    );
  });

  it('parses plaintext and encrypted date-only names', () => {
    expect(parseSecurityLabsArtifactName('security-labs-2026.12.04.zip')).toEqual({
      version: '2026.12.04',
      encrypted: false,
      resourceType: 'security_labs',
    });
    expect(parseSecurityLabsArtifactName('security-labs-encrypted-2026.12.04.zip')).toEqual({
      version: '2026.12.04',
      encrypted: true,
      resourceType: 'security_labs',
    });
  });

  it('ignores timestamped names, which this version cannot parse', () => {
    expect(parseSecurityLabsArtifactName('security-labs-2026.12.04-161524.zip')).toBeUndefined();
    expect(
      parseSecurityLabsArtifactName('security-labs-encrypted-2026.12.04-161524.zip')
    ).toBeUndefined();
  });
});
