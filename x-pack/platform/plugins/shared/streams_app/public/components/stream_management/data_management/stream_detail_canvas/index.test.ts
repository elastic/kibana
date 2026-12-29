/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  REMOTE_ELASTICSEARCH_TYPE,
  type ElasticsearchDestinationViewModel,
  type RemoteElasticsearchDestinationViewModel,
  type S3DestinationViewModel,
} from '../../../streams_layout/destinations/types';
import { buildConfiguredDestinationNode, buildDiscardNode } from '.';

const elasticsearchDestination: ElasticsearchDestinationViewModel = {
  id: 'es-prod',
  name: 'Production',
  type: 'elasticsearch',
  signals: ['logs'],
  mode: 'static',
  indexBySignal: { logs: 'logs-prod' },
  writePatternsBySignal: {},
};

const s3Destination: S3DestinationViewModel = {
  id: 'archive',
  name: 'Archive',
  type: 's3',
  signals: ['logs'],
  bucket: 'my-archive',
  region: 'eu-west-1',
};

describe('buildConfiguredDestinationNode', () => {
  it('announces a disconnected S3 destination as having no source', () => {
    const node = buildConfiguredDestinationNode(s3Destination, false, [], false);

    expect(node.ariaLabel).toBe('Destination: Archive, Logs, no source');
    expect(node.data.notice).toBe('No source');
  });

  it('gives Amazon S3 its logo and the Elasticsearch destinations the database icon', () => {
    const remoteDestination: RemoteElasticsearchDestinationViewModel = {
      id: 'backup',
      name: 'Backup',
      type: REMOTE_ELASTICSEARCH_TYPE,
      signals: ['logs'],
      endpoint: 'https://my-cluster.es.example.com:9243',
      mode: 'static',
      indexBySignal: { logs: 'remote-logs' },
    };
    const iconOf = (destination: Parameters<typeof buildConfiguredDestinationNode>[0]) =>
      buildConfiguredDestinationNode(destination, true, [], true).data.iconType;

    expect(iconOf(s3Destination)).toBe('logoAWS');
    expect(iconOf(elasticsearchDestination)).toBe('database');
    expect(iconOf(remoteDestination)).toBe('database');
  });

  it('sets the saved source flag apart from the staged connection', () => {
    expect(buildConfiguredDestinationNode(s3Destination, true, [], false).data.hasSavedSource).toBe(
      false
    );
    expect(buildConfiguredDestinationNode(s3Destination, false, [], true).data.hasSavedSource).toBe(
      true
    );
    expect(buildConfiguredDestinationNode(s3Destination, false, [], true).data.notice).toBe(
      'No source'
    );
  });

  it('sets the saved source flag on an Elasticsearch destination', () => {
    const destination = {
      id: 'es-app',
      name: 'App',
      type: 'elasticsearch' as const,
      signals: ['logs' as const],
      mode: 'static' as const,
      indexBySignal: { logs: 'logs-app-default' },
      writePatternsBySignal: {},
    };

    expect(buildConfiguredDestinationNode(destination, true, [], false).data.hasSavedSource).toBe(
      false
    );
    expect(buildConfiguredDestinationNode(destination, false, [], true).data.hasSavedSource).toBe(
      true
    );
  });

  it('announces a connected S3 destination without the no source suffix', () => {
    const node = buildConfiguredDestinationNode(s3Destination, true, [], true);

    expect(node.ariaLabel).toBe('Destination: Archive, Logs');
    expect(node.data.subtitle).toBe('my-archive');
  });

  it('prefers the description over the destination target as the subtitle', () => {
    const node = buildConfiguredDestinationNode(
      { ...s3Destination, description: 'Long-term log archive' },
      true,
      [],
      true
    );

    expect(node.data.subtitle).toBe('Long-term log archive');
    expect(node.data.bucket).toBe('my-archive');
  });

  it('shows the description for a connected Elasticsearch destination', () => {
    const node = buildConfiguredDestinationNode(
      {
        id: 'es-app',
        name: 'App',
        description: 'Application logs',
        type: 'elasticsearch',
        signals: ['logs'],
        mode: 'static',
        indexBySignal: { logs: 'logs-app-default' },
        writePatternsBySignal: {},
      },
      true,
      ['logs-app-default'],
      true
    );

    expect(node.data.subtitle).toBe('Application logs');
  });

  it('keeps the description beside the no source notice', () => {
    const node = buildConfiguredDestinationNode(
      { ...s3Destination, description: 'Long-term log archive' },
      false,
      [],
      false
    );

    expect(node.data.notice).toBe('No source');
    expect(node.data.subtitle).toBe('Long-term log archive');
  });

  it('has no notice once a source is connected', () => {
    expect(buildConfiguredDestinationNode(s3Destination, true, [], true).data.notice).toBe(
      undefined
    );
  });

  describe('remote Elasticsearch', () => {
    const remoteDestination = (
      partial: Partial<RemoteElasticsearchDestinationViewModel> = {}
    ): RemoteElasticsearchDestinationViewModel => ({
      id: 'backup',
      name: 'Backup',
      type: REMOTE_ELASTICSEARCH_TYPE,
      signals: ['logs', 'traces'],
      endpoint: 'https://my-cluster.es.example.com:9243/proxy/',
      mode: 'static',
      indexBySignal: { logs: 'remote-logs', traces: 'remote-traces' },
      ...partial,
    });

    it('announces a disconnected remote destination as having no source', () => {
      const node = buildConfiguredDestinationNode(remoteDestination(), false, [], false);

      expect(node.ariaLabel).toBe('Destination: Backup, Logs, Traces, no source');
      expect(node.data.notice).toBe('No source');
    });

    it('shows the endpoint host for a connected remote destination', () => {
      const node = buildConfiguredDestinationNode(remoteDestination(), true, [], true);

      expect(node.ariaLabel).toBe('Destination: Backup, Logs, Traces');
      expect(node.data.subtitle).toBe('my-cluster.es.example.com:9243');
    });

    it('prefers the description over the endpoint host', () => {
      const node = buildConfiguredDestinationNode(
        remoteDestination({ description: 'Long-term copy' }),
        true,
        [],
        true
      );

      expect(node.data.subtitle).toBe('Long-term copy');
    });

    it.each(['not a url', 'my-cluster:9200'])(
      'falls back to the full endpoint for %s',
      (endpoint) => {
        const node = buildConfiguredDestinationNode(
          remoteDestination({ endpoint }),
          true,
          [],
          true
        );

        expect(node.data.subtitle).toBe(endpoint);
      }
    );

    it('carries the endpoint and remote index names for search, but no local index count', () => {
      const node = buildConfiguredDestinationNode(remoteDestination(), true, ['local-index'], true);

      expect(node.ariaLabel).not.toMatch(/ind(ex|ices)/);
      expect(node.data.indexCount).toBeUndefined();
      expect(node.data.streamName).toBeUndefined();
      expect(node.data.endpoint).toBe('https://my-cluster.es.example.com:9243/proxy/');
      expect(node.data.remoteIndexNames).toEqual(['remote-logs', 'remote-traces']);
      expect(node.data.targetedIndexNames).toBeUndefined();
    });
  });

  describe('destinationType', () => {
    it('is set to elasticsearch for an Elasticsearch destination', () => {
      const node = buildConfiguredDestinationNode(
        elasticsearchDestination,
        true,
        ['logs-prod'],
        true
      );

      expect(node.data.destinationType).toBe('elasticsearch');
    });

    it('is set to s3 for an S3 destination', () => {
      const node = buildConfiguredDestinationNode(s3Destination, true, [], true);

      expect(node.data.destinationType).toBe('s3');
    });
  });

  // Stats come from the stats manager. They never enter the node data, because a change to the
  // data rebuilds the graph and runs the layout again.
  describe('node data', () => {
    it('holds configuration only, for an Elasticsearch destination', () => {
      const node = buildConfiguredDestinationNode(
        elasticsearchDestination,
        true,
        ['logs-prod'],
        true
      );

      expect(Object.keys(node.data).sort()).toEqual([
        'destinationId',
        'destinationType',
        'hasSavedSource',
        'iconType',
        'indexCount',
        'signals',
        'streamName',
        'subtitle',
        'targetedIndexNames',
        'title',
      ]);
    });

    it('holds configuration only, for an S3 destination', () => {
      const node = buildConfiguredDestinationNode(s3Destination, true, [], true);

      expect(Object.keys(node.data).sort()).toEqual([
        'bucket',
        'destinationId',
        'destinationType',
        'hasSavedSource',
        'iconType',
        'signals',
        'subtitle',
        'title',
      ]);
    });
  });
});

describe('buildDiscardNode', () => {
  it('is a protected destination node without configuration', () => {
    const node = buildDiscardNode();

    expect(node.id).toBe('configured-destination-streams--discard');
    expect(node.deletable).toBe(false);
    expect(node.data).toEqual(
      expect.objectContaining({
        isDiscard: true,
        destinationId: 'streams--discard',
        title: 'Discard',
        hasSavedSource: false,
      })
    );
    expect(node.data.destinationType).toBeUndefined();
    expect(node.data.signals).toBeUndefined();
  });
});
