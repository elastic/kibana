/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { IconType } from '@elastic/eui';
import { ConnectorIconsMap } from '@kbn/connector-specs/icons';
import type { IBasePath } from '@kbn/core-http-browser';
import { ELASTIC_INTERNAL_ORIGIN_QUERY_PARAM } from '@kbn/core-http-common';

export const DEFAULT_CONNECTOR_TYPE_ICON = 'plugs';

export interface ResolveConnectorTypeIconParams {
  actionTypeId: string;
  iconUrl?: string;
  basePath?: Pick<IBasePath, 'prepend'>;
  actionTypeRegistry?: {
    has(id: string): boolean;
    get(id: string): { iconClass: IconType } | undefined;
  };
  /** Set to false for callers that require an icon known without querying the server. */
  includeRoute?: boolean;
}

/** Resolves a connector icon and returns undefined when no source is available. */
export const resolveConnectorTypeIcon = ({
  actionTypeId,
  iconUrl,
  basePath,
  actionTypeRegistry,
  includeRoute = true,
}: ResolveConnectorTypeIconParams): IconType | undefined => {
  const iconPath = `/internal/actions/connector_types/${encodeURIComponent(actionTypeId)}/icon`;
  // An img request cannot send Kibana's internal-origin header.
  const routeUrl = `${iconPath}?${ELASTIC_INTERNAL_ORIGIN_QUERY_PARAM}=true`;

  if (iconUrl) {
    const source = iconUrl === iconPath ? routeUrl : iconUrl;
    return basePath && source.startsWith('/') && !source.startsWith('//')
      ? basePath.prepend(source)
      : source;
  }

  const inTreeIcon = ConnectorIconsMap.get(actionTypeId);
  if (inTreeIcon) {
    return inTreeIcon;
  }

  const classicIcon = actionTypeRegistry?.has(actionTypeId)
    ? actionTypeRegistry.get(actionTypeId)?.iconClass
    : undefined;
  if (classicIcon) {
    return classicIcon;
  }

  if (basePath && includeRoute) {
    return basePath.prepend(routeUrl);
  }
};
