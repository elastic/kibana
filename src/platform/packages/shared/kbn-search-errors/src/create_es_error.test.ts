/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { CoreStart } from '@kbn/core/public';
import { coreMock } from '@kbn/core/public/mocks';
import type { IEsError } from './types';
import { createEsError } from './create_es_error';
import { EsError } from './es_error';
import { renderSearchError } from './render_search_error';
import { RemoteClusterNotFoundError } from './remote_cluster_not_found_error';
import { UnknownIndexError } from './unknown_index_error';

const services = {
  application: coreMock.createStart().application,
  docLinks: { links: {} } as CoreStart['docLinks'],
};

const verificationError = (reason: string): IEsError => ({
  statusCode: 400,
  message: 'verification_exception',
  attributes: { error: { type: 'verification_exception', reason } },
});

describe('createEsError', () => {
  describe('when the data sources of the search are missing', () => {
    const openInInspector = jest.fn();
    const error = createEsError(
      verificationError('Unknown index [pm-missing-a,pm-missing-b]'),
      openInInspector,
      services
    );

    it('returns an UnknownIndexError with the missing data sources', () => {
      expect(error).toBeInstanceOf(UnknownIndexError);
      expect(error).toHaveProperty('indexNames', ['pm-missing-a', 'pm-missing-b']);
    });

    it('keeps everything other consumers of EsError rely on', () => {
      expect(error).toBeInstanceOf(EsError);
      expect(error.message).toBe('Unknown index [pm-missing-a,pm-missing-b]');
      expect(renderSearchError(error)).toEqual(
        expect.objectContaining({ title: 'Cannot retrieve search results' })
      );
      expect(error).toHaveProperty('openInInspector', openInInspector);
    });
  });

  describe('when Elasticsearch reports an index as not found', () => {
    // As returned for "FROM kibana_sample_data_logs, pm-missing-logs", where only one source exists.
    const indexNotFoundCause = {
      type: 'index_not_found_exception',
      reason: 'no such index [pm-missing-logs]',
      'resource.type': 'index_or_alias',
      'resource.id': 'pm-missing-logs',
      index_uuid: '_na_',
      index: 'pm-missing-logs',
    };
    const error = createEsError(
      {
        statusCode: 404,
        message: 'index_not_found_exception',
        attributes: { error: { ...indexNotFoundCause, root_cause: [indexNotFoundCause] } },
      },
      jest.fn(),
      services
    );

    it('returns an UnknownIndexError with the missing data source', () => {
      expect(error).toBeInstanceOf(UnknownIndexError);
      expect(error).toHaveProperty('indexNames', ['pm-missing-logs']);
    });
  });

  it('returns a RemoteClusterNotFoundError when the search names a remote cluster that is not set up', () => {
    // As returned for "FROM remote_cluster:logs | STATS c = COUNT(*)".
    const noSuchRemoteClusterCause = {
      type: 'no_such_remote_cluster_exception',
      reason: 'no such remote cluster: [remote_cluster]',
    };
    const error = createEsError(
      {
        statusCode: 404,
        message: 'no_such_remote_cluster_exception',
        attributes: {
          error: { ...noSuchRemoteClusterCause, root_cause: [noSuchRemoteClusterCause] },
        },
      },
      jest.fn(),
      services
    );

    expect(error).toBeInstanceOf(RemoteClusterNotFoundError);
    expect(error).toBeInstanceOf(EsError);
    expect(error).toHaveProperty('clusterName', 'remote_cluster');
  });

  it('returns an UnknownIndexError when the index is missing on a remote cluster that is set up', () => {
    const error = createEsError(
      verificationError('Unknown index [my_remote:logs-web]'),
      jest.fn(),
      services
    );

    expect(error).toBeInstanceOf(UnknownIndexError);
    expect(error).not.toBeInstanceOf(RemoteClusterNotFoundError);
    expect(error).toHaveProperty('indexNames', ['my_remote:logs-web']);
  });

  it('returns a plain EsError for other verification problems', () => {
    const error = createEsError(
      verificationError('Found 1 problem\nline 1:51: Unknown column [not_a_field]'),
      jest.fn(),
      services
    );

    expect(error).toBeInstanceOf(EsError);
    expect(error).not.toBeInstanceOf(UnknownIndexError);
  });
});
