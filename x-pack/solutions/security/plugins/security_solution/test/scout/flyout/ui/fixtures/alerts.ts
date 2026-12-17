/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsClient } from '@kbn/scout-security';
import { decode, encode } from '@kbn/rison';

/** The URL param the document flyout (alerts page) writes its state to. */
export const FLYOUT_V2_URL_PARAM = 'flyoutV2';

/** The pre-v2 expandable flyout URL param, still accepted and translated on load. */
export const LEGACY_FLYOUT_URL_PARAM = 'flyout';

export interface AlertDocument {
  id: string;
  index: string;
  timestamp: string;
}

/**
 * Returns the `_id`, concrete `_index` and `@timestamp` of the first alert raised by `ruleName` in
 * the space. Entry-link tests need them to build the URLs that external surfaces (cases, rule
 * notifications, shared links) point at.
 */
export const getAlertDocument = async (
  esClient: EsClient,
  spaceId: string,
  ruleName: string
): Promise<AlertDocument> => {
  const index = `.alerts-security.alerts-${spaceId}`;
  await esClient.indices.refresh({ index });
  const result = await esClient.search<{ '@timestamp': string }>({
    index,
    size: 1,
    query: { term: { 'kibana.alert.rule.name': ruleName } },
    _source: ['@timestamp'],
  });
  const hit = result.hits.hits[0];
  if (!hit?._id || !hit._source) {
    throw new Error(`No alert found for rule "${ruleName}" in space "${spaceId}"`);
  }
  return { id: hit._id, index: hit._index, timestamp: hit._source['@timestamp'] };
};

/** URL param of the flyouts opened above Timeline (Timeline's own history group). */
export const FLYOUT_V2_TIMELINE_URL_PARAM = 'flyoutV2Timeline';

/**
 * Decodes a flyout URL param (`flyoutV2` by default, or `flyoutV2Timeline`) into its descriptor
 * kinds (root first, then child).
 */
export const getFlyoutV2Kinds = (url: string, param: string = FLYOUT_V2_URL_PARAM): string[] => {
  const raw = new URL(url).searchParams.get(param);
  if (!raw) return [];
  const decoded = decode(raw) as Array<{ kind: string }> | null;
  return (decoded ?? []).map(({ kind }) => kind);
};

/** Encodes flyout descriptors (root first, then child) into a `flyoutV2` URL param value. */
export const encodeFlyoutV2 = (
  descriptors: Array<{ kind: string } & Record<string, string>>
): string => encode(descriptors);
