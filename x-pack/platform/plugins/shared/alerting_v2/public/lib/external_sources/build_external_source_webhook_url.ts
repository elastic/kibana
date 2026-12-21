/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildInboundEventsUrl } from '@kbn/actions-plugin/common';
import type { ExternalSourceType } from '@kbn/alerting-v2-schemas';
import type { IBasePath } from '@kbn/core-http-browser';
import { getSpaceIdFromPath } from '@kbn/core-spaces-common';
import { EXTERNAL_SOURCE_CONNECTOR_TYPE_IDS } from '../../../common/external_sources/external_source_connector_type_ids';

const isUsablePublicBaseUrl = (value: string | undefined): value is string =>
  Boolean(value) && value !== '/';

/**
 * The URL an external system posts events to for the connector of an external source. It is
 * built on `server.publicBaseUrl` when that is set, and otherwise on the origin of the current
 * page, so the copied URL is absolute either way.
 */
export const buildExternalSourceWebhookUrl = ({
  basePath,
  origin,
  type,
  connectorId,
}: {
  basePath: IBasePath;
  origin: string;
  type: ExternalSourceType;
  connectorId: string;
}): string => {
  const { serverBasePath, publicBaseUrl } = basePath;
  const { spaceId } = getSpaceIdFromPath(basePath.get(), serverBasePath);

  return buildInboundEventsUrl({
    publicBaseUrl: isUsablePublicBaseUrl(publicBaseUrl)
      ? publicBaseUrl
      : `${origin}${serverBasePath}`,
    spaceId,
    connectorTypeId: EXTERNAL_SOURCE_CONNECTOR_TYPE_IDS[type],
    connectorId,
  });
};
