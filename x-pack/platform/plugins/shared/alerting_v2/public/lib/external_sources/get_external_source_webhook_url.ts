/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildInboundEventsUrl } from '@kbn/actions-plugin/common';
import type { ExternalSourceType } from '@kbn/alerting-v2-schemas';
import type { IBasePath } from '@kbn/core/public';
import { getSpaceIdFromPath } from '@kbn/core-spaces-common';
import { EXTERNAL_SOURCE_CONNECTOR_TYPE_IDS } from '../../../common/external_sources/external_source_connector_type_ids';

interface ExternalSourceWebhookUrl {
  url: string;
  isPublicBaseUrlConfigured: boolean;
}

const isUsablePublicBaseUrl = (value: string | undefined): value is string =>
  value !== undefined && value !== '' && value !== '/';

interface GetExternalSourceWebhookUrlParams {
  type: ExternalSourceType;
  connectorId: string;
  basePath: Pick<IBasePath, 'get' | 'serverBasePath' | 'publicBaseUrl'>;
}

/**
 * The URL an external system POSTs events to for the connector behind an external source. Without a
 * usable public base URL it is a path relative to the Kibana host, prefixed with the server base path.
 */
export const getExternalSourceWebhookUrl = ({
  type,
  connectorId,
  basePath,
}: GetExternalSourceWebhookUrlParams): ExternalSourceWebhookUrl => {
  const { publicBaseUrl, serverBasePath } = basePath;
  const { spaceId } = getSpaceIdFromPath(basePath.get(), serverBasePath);
  const isPublicBaseUrlConfigured = isUsablePublicBaseUrl(publicBaseUrl);

  return {
    url: buildInboundEventsUrl({
      publicBaseUrl: isPublicBaseUrlConfigured ? publicBaseUrl : serverBasePath,
      spaceId,
      connectorTypeId: EXTERNAL_SOURCE_CONNECTOR_TYPE_IDS[type],
      connectorId,
    }),
    isPublicBaseUrlConfigured,
  };
};
