/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildInboundEventsUrl } from '@kbn/actions-plugin/common';
import type { ExternalSourceType } from '@kbn/alerting-v2-schemas';
import { connectorsSpecs } from '@kbn/connector-specs';
import type { IBasePath } from '@kbn/core/public';
import { getSpaceIdFromPath } from '@kbn/core-spaces-common';

/**
 * Connector type of the receive-only connector Kibana creates for each external source type. Mirrors
 * the server-side map, and is a `Record` so a new type fails to compile until it is mapped.
 */
export const EXTERNAL_SOURCE_CONNECTOR_TYPE_IDS: Readonly<Record<ExternalSourceType, string>> = {
  datadog: connectorsSpecs.Datadog.metadata.id,
};

export interface ExternalSourceWebhookUrl {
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
 * usable public base URL it is a path relative to the Kibana host, as in the connector flyout.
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
      ...(isPublicBaseUrlConfigured ? { publicBaseUrl } : {}),
      spaceId,
      connectorTypeId: EXTERNAL_SOURCE_CONNECTOR_TYPE_IDS[type],
      connectorId,
    }),
    isPublicBaseUrlConfigured,
  };
};
