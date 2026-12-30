/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parseDocument } from 'yaml';
import {
  ELASTICSEARCH_URL_FORMAT,
  applyLocalValues,
  getInClusterElasticsearchUrl,
  removeLocalValues,
  serializeValues,
} from './controller_values';

const VALUES = `# Local development values.
config:
  processing:
    # Empty string disables the ECP hardware-profile node affinity on collector pods.
    hardware_profile: ""
    image:
      repository: docker.elastic.co/observability-ci/streams-collector
  routing:
    acls:
      - user: motel-ingest-collector
        permissions:
          - resource: topic
            name: mi.raw.*
            operations: [write, describe]
`;

describe('applyLocalValues', () => {
  it('sets the Elasticsearch URL format and adds the index collector ACL', () => {
    const document = parseDocument(VALUES);

    expect(applyLocalValues(document)).toBe(true);

    const { config } = document.toJS();
    expect(config.processing.elasticsearch_url_format).toBe(ELASTICSEARCH_URL_FORMAT);
    expect(config.routing.acls.map(({ user }: { user: string }) => user)).toEqual([
      'motel-ingest-collector',
      'motel-index-collector',
    ]);
  });

  it('keeps comments and everything it did not add', () => {
    const document = parseDocument(VALUES);
    applyLocalValues(document);

    const output = serializeValues(document);
    expect(output).toContain('# Local development values.');
    expect(output).toContain('# Empty string disables the ECP hardware-profile');
    expect(output).toContain('operations: [write, describe]');
  });

  it('changes nothing the second time', () => {
    const document = parseDocument(VALUES);
    applyLocalValues(document);

    expect(applyLocalValues(document)).toBe(false);
  });

  it('creates the ACL list when the file has none', () => {
    const document = parseDocument('config:\n  processing: {}\n');

    applyLocalValues(document);

    expect(document.toJS().config.routing.acls).toHaveLength(1);
  });
});

describe('removeLocalValues', () => {
  it('restores the file to what it was', () => {
    const document = parseDocument(VALUES);
    applyLocalValues(document);

    expect(removeLocalValues(document)).toBe(true);
    expect(serializeValues(document)).toBe(VALUES);
  });

  it('leaves a URL format someone else set alone', () => {
    const document = parseDocument(
      'config:\n  processing:\n    elasticsearch_url_format: "https://%s.example"\n'
    );

    expect(removeLocalValues(document)).toBe(false);
  });
});

describe('getInClusterElasticsearchUrl', () => {
  it('fills the project id into the URL format', () => {
    expect(getInClusterElasticsearchUrl('dev')).toBe('http://dev.es.svc.cluster.local:9200');
  });
});
