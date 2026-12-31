/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { configChecksum, indentBlock, renderManifest } from './manifests';

describe('renderManifest', () => {
  const values = {
    NAMESPACE: 'es',
    TARGET_ID: 'dev',
    ES_HOST: 'host.docker.internal',
    ES_PORT: '9200',
    ES_CA_PEM: 'certificate',
    CONFIG_CHECKSUM: 'abc',
  };

  it('fills in every placeholder', () => {
    const manifest = renderManifest('k8s/es_proxy.yaml', values);

    expect(manifest).toContain('namespace: es');
    expect(manifest).not.toMatch(/__[A-Z0-9_]+__/);
  });

  it('fails rather than apply a half-rendered manifest', () => {
    const { TARGET_ID, ...incomplete } = values;

    expect(() => renderManifest('k8s/es_proxy.yaml', incomplete)).toThrow(
      'no value for placeholder __TARGET_ID__'
    );
  });
});

describe('indentBlock', () => {
  it('indents every line and drops the trailing newline', () => {
    expect(indentBlock('a\nb\n', 2)).toBe('  a\n  b');
  });
});

describe('configChecksum', () => {
  it('changes when any part changes', () => {
    expect(configChecksum('a', 'b')).toBe(configChecksum('a', 'b'));
    expect(configChecksum('a', 'b')).not.toBe(configChecksum('a', 'c'));
  });
});
