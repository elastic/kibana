/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { IconType } from '@elastic/eui';
import { getConnectorSpec } from '@kbn/connector-specs';
import { ConnectorIconsMap } from '@kbn/connector-specs/icons';
import type { IBasePath } from '@kbn/core-http-browser';
import { ELASTIC_INTERNAL_ORIGIN_QUERY_PARAM } from '@kbn/core-http-common';

export const DEFAULT_CONNECTOR_TYPE_ICON = 'plugs';

export interface ResolveConnectorTypeIconParams {
  actionTypeId: string;
  basePath?: Pick<IBasePath, 'prepend'>;
  actionTypeRegistry?: {
    has(id: string): boolean;
    get(id: string): { iconClass: IconType } | undefined;
  };
}

/** Resolves a connector icon and returns undefined when no source is available. */
export const resolveConnectorTypeIcon = ({
  actionTypeId,
  basePath,
  actionTypeRegistry,
}: ResolveConnectorTypeIconParams): IconType | undefined => {
  const bundledIcon =
    ConnectorIconsMap.get(actionTypeId) ?? getConnectorSpec(actionTypeId)?.metadata.icon;
  if (bundledIcon) {
    return bundledIcon;
  }

  const classicIcon = actionTypeRegistry?.has(actionTypeId)
    ? actionTypeRegistry.get(actionTypeId)?.iconClass
    : undefined;
  if (classicIcon) {
    return classicIcon;
  }

  if (basePath) {
    return basePath.prepend(
      `/internal/actions/connector_types/${encodeURIComponent(
        actionTypeId
      )}/icon?${ELASTIC_INTERNAL_ORIGIN_QUERY_PARAM}=true`
    );
  }
};
