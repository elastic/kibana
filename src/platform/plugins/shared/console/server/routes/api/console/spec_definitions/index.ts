/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createHash } from 'crypto';
import type { RequestHandler } from '@kbn/core/server';
import type { RouteDependencies } from '../../..';
import type { KibanaApiDocLinksMap } from '../../../../../common/types/api_responses';
import kibanaApiDocLinks from '../../../../lib/spec_definitions/kibana_api_doc_links/generated_kibana_api_doc_links.json';
import { compactSpecDefinitions } from '../../../../services/compact_spec_definitions';
import type { SpecDefinitionsJson } from '../../../../types';

interface SpecDefinitionsRouteResponse {
  es: SpecDefinitionsJson;
  kibana: SpecDefinitionsJson & {
    docLinks: KibanaApiDocLinksMap;
  };
}

interface CachedResponse {
  body: string;
  etag: string;
}

const ETAG_ENCODING_SUFFIXES = ['identity', 'gzip', 'deflate', 'br'] as const;

const matchesEtag = (header: string | string[] | undefined, etag: string): boolean => {
  const values = Array.isArray(header) ? header : [header];
  return values.some((value) =>
    value?.split(',').some((candidate) => {
      const normalized = candidate.trim();
      if (normalized === '*') {
        return true;
      }
      const unquoted = normalized.replace(/^W\//, '').replace(/^"(.+)"$/, '$1');
      return (
        unquoted === etag ||
        ETAG_ENCODING_SUFFIXES.some((encoding) => unquoted === `${etag}-${encoding}`)
      );
    })
  );
};

const EMPTY_KIBANA_SPEC: SpecDefinitionsJson = {
  name: 'kibana',
  globals: {},
  endpoints: {},
};

export const registerSpecDefinitionsRoute = ({
  router,
  log,
  services,
  getKibanaApiSpec,
}: RouteDependencies) => {
  let cachedResponse: CachedResponse | undefined;
  const compactOrFallback = (
    definitions: SpecDefinitionsJson,
    label: string
  ): SpecDefinitionsJson => {
    try {
      return compactSpecDefinitions(definitions);
    } catch (error) {
      // Compaction only shrinks the payload; if it fails, fall back to the
      // uncompacted definitions so a single throw can't disable Console
      // autocomplete. The client resolves the inline rules without globals.
      log.warn(
        `Failed to compact Console ${label} spec definitions, serving uncompacted: ${error}`
      );
      return definitions;
    }
  };
  const getCachedResponse = (): CachedResponse => {
    if (!cachedResponse) {
      const es = compactOrFallback(services.specDefinitionService.asJson(), 'Elasticsearch');
      const kibanaCompacted = compactOrFallback(
        getKibanaApiSpec?.() ?? EMPTY_KIBANA_SPEC,
        'Kibana'
      );
      const specResponse: SpecDefinitionsRouteResponse = {
        es,
        kibana: {
          ...kibanaCompacted,
          docLinks: kibanaApiDocLinks,
        },
      };
      const body = JSON.stringify(specResponse);
      cachedResponse = {
        body,
        etag: createHash('sha256').update(body).digest('hex'),
      };
    }
    return cachedResponse;
  };

  const handler: RequestHandler = async (ctx, request, response) => {
    const { body, etag } = getCachedResponse();
    const headers = {
      'cache-control': 'private, no-cache',
      'content-type': 'application/json',
      etag,
      vary: 'accept-encoding',
    };
    if (matchesEtag(request.headers['if-none-match'], etag)) {
      return response.notModified({ headers });
    }
    return response.ok({ body, headers });
  };

  router.get(
    {
      path: '/api/console/api_server',
      security: {
        authz: {
          enabled: false,
          reason: 'Low effort request for config info',
        },
      },
      validate: false,
    },
    handler
  );
};
