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

export interface ConnectorTypeIconServices {
  basePath: Pick<IBasePath, 'prepend'>;
  actionTypeRegistry: {
    has(id: string): boolean;
    get(id: string): { iconClass: IconType } | undefined;
  };
}

export const DEFAULT_CONNECTOR_TYPE_ICON = 'plugs';

export interface ResolveConnectorTypeIconParams extends Partial<ConnectorTypeIconServices> {
  actionTypeId: string;
  iconUrl?: string;
  /** Set to false for callers that require an icon known without querying the server. */
  includeRoute?: boolean;
  failedIcons?: ReadonlySet<IconType>;
}

/** Resolves the next usable icon and returns undefined when no candidate remains. */
export const resolveConnectorTypeIcon = ({
  actionTypeId,
  iconUrl,
  basePath,
  actionTypeRegistry,
  includeRoute = true,
  failedIcons,
}: ResolveConnectorTypeIconParams): IconType | undefined => {
  const iconPath = `/internal/actions/connector_types/${encodeURIComponent(actionTypeId)}/icon`;
  // An img request cannot send Kibana's internal-origin header.
  const routeUrl = `${iconPath}?${ELASTIC_INTERNAL_ORIGIN_QUERY_PARAM}=true`;

  if (iconUrl) {
    const source = iconUrl === iconPath ? routeUrl : iconUrl;
    const explicitIcon =
      basePath && source.startsWith('/') && !source.startsWith('//')
        ? basePath.prepend(source)
        : source;
    if (!failedIcons?.has(explicitIcon)) {
      return explicitIcon;
    }
  }

  const inTreeIcon = ConnectorIconsMap.get(actionTypeId);
  if (inTreeIcon && !failedIcons?.has(inTreeIcon)) {
    return inTreeIcon;
  }

  const classicIcon = actionTypeRegistry?.has(actionTypeId)
    ? actionTypeRegistry.get(actionTypeId)?.iconClass
    : undefined;
  if (classicIcon && !failedIcons?.has(classicIcon)) {
    return classicIcon;
  }

  if (basePath && includeRoute) {
    const url = basePath.prepend(routeUrl);
    if (!failedIcons?.has(url)) {
      return url;
    }
  }
};
