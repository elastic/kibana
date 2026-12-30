/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import Boom from '@hapi/boom';
import type { SourceMap } from '@kbn/apm-api-shared';
import { APM_SOURCE_MAP_INDEX } from '@kbn/apm-sources-access-plugin/server';
import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import type { Logger } from '@kbn/core/server';
import type { ApmSourceMap } from './create_apm_source_map_index_template';
import { getEncodedContent, getSourceMapId } from './sourcemap_utils';

/**
 * The source map document an upload replaces, read before the upload so the write can require it to be unchanged.
 * `fleetId` is undefined when the document belongs to another service name, version or bundle filepath that maps to the same id.
 */
export type ExistingApmSourceMap =
  | { exists: false }
  | { exists: true; fleetId: string | undefined; seqNo: number; primaryTerm: number };

interface SourceMapIdParams {
  bundleFilepath: string;
  serviceName: string;
  serviceVersion: string;
}

export async function createApmSourceMap({
  internalESClient,
  logger,
  fleetId,
  created,
  sourceMapContent,
  bundleFilepath,
  serviceName,
  serviceVersion,
  existing,
}: {
  internalESClient: ElasticsearchClient;
  logger: Logger;
  fleetId: string;
  created: string;
  sourceMapContent: SourceMap;
  bundleFilepath: string;
  serviceName: string;
  serviceVersion: string;
  /** When given, the write fails with a conflict if the document changed since it was read. */
  existing?: ExistingApmSourceMap;
}) {
  const { contentEncoded, contentHash } = await getEncodedContent(sourceMapContent);
  const doc: ApmSourceMap = {
    fleet_id: fleetId,
    created,
    content: contentEncoded,
    content_sha256: contentHash,
    file: { path: bundleFilepath },
    service: { name: serviceName, version: serviceVersion },
  };

  const id = getSourceMapId({ serviceName, serviceVersion, bundleFilepath });
  logger.debug(`Create APM source map: "${id}"`);
  try {
    return await internalESClient.index<ApmSourceMap>({
      index: APM_SOURCE_MAP_INDEX,
      id,
      body: doc,
      ...getConcurrencyControl(existing),
    });
  } catch (error) {
    if (error instanceof errors.ResponseError && error.statusCode === 409) {
      throw Boom.conflict(
        'Another source map for this service name, service version and bundle filepath was uploaded at the same time. Retry the upload.'
      );
    }
    throw error;
  }
}

const getConcurrencyControl = (existing: ExistingApmSourceMap | undefined) => {
  if (existing === undefined) {
    return {};
  }
  return existing.exists
    ? { if_seq_no: existing.seqNo, if_primary_term: existing.primaryTerm }
    : { op_type: 'create' as const };
};

export async function getExistingApmSourceMap({
  internalESClient,
  ...sourceMapIdParams
}: SourceMapIdParams & {
  internalESClient: ElasticsearchClient;
}): Promise<ExistingApmSourceMap> {
  const {
    found,
    _source: source,
    _seq_no: seqNo,
    _primary_term: primaryTerm,
  } = await internalESClient.get<Pick<ApmSourceMap, 'fleet_id' | 'file' | 'service'>>(
    {
      index: APM_SOURCE_MAP_INDEX,
      id: getSourceMapId(sourceMapIdParams),
      _source: ['fleet_id', 'file.path', 'service.name', 'service.version'],
    },
    { ignore: [404] }
  );
  // Elasticsearch returns the sequence number and primary term with every found document
  if (!found || !source || seqNo === undefined || primaryTerm === undefined) {
    return { exists: false };
  }
  // The id joins the fields with a hyphen, so another service name, version and bundle filepath can share it.
  const { bundleFilepath, serviceName, serviceVersion } = sourceMapIdParams;
  const isSameSourceMap =
    source.service.name === serviceName &&
    source.service.version === serviceVersion &&
    source.file.path === bundleFilepath;
  return {
    exists: true,
    fleetId: isSameSourceMap ? source.fleet_id : undefined,
    seqNo,
    primaryTerm,
  };
}
