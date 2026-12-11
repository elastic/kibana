/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IconType } from '@elastic/eui';
import type { HttpStart } from '@kbn/core/public';
import { ConnectorIconsMap } from '@kbn/connector-specs/icons';
import type { ActionTypeRegistryContract } from '../../types';

export type GetConnectorTypeIconFn = (actionTypeId: string, specIcon?: string) => IconType;

const DEFAULT_ICON = 'plugs';

/**
 * Resolves the icon of a connector type, in order: the icon its spec serves (an EUI glyph
 * name or a relative `/internal/` URL), the in-tree icon, the icon of a registered UI type,
 * and a generic plug.
 */
export function resolveConnectorTypeIcon({
  actionTypeId,
  specIcon,
  actionTypeRegistry,
  basePath,
}: {
  actionTypeId: string;
  specIcon?: string;
  actionTypeRegistry: Pick<ActionTypeRegistryContract, 'has' | 'get'>;
  basePath?: Pick<HttpStart['basePath'], 'prepend'>;
}): IconType {
  const trimmedSpecIcon = specIcon?.trim();
  if (trimmedSpecIcon) {
    return trimmedSpecIcon.startsWith('/internal/') && basePath
      ? basePath.prepend(trimmedSpecIcon)
      : trimmedSpecIcon;
  }

  const lazyIcon = ConnectorIconsMap.get(actionTypeId);
  if (lazyIcon) return lazyIcon;

  const actionTypeModel = actionTypeRegistry.has(actionTypeId)
    ? actionTypeRegistry.get(actionTypeId)
    : undefined;
  return actionTypeModel?.iconClass || DEFAULT_ICON;
}
