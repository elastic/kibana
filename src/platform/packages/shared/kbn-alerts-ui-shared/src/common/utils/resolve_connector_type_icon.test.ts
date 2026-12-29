/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { ConnectorIconsMap } from '@kbn/connector-specs/icons';
import type { ResolveConnectorTypeIconParams } from './resolve_connector_type_icon';
import { resolveConnectorTypeIcon } from './resolve_connector_type_icon';

const actionTypeId = '.catalog/a';
const basePath = { prepend: (path: string) => `/base${path}` };
const routeUrl =
  '/base/internal/actions/connector_types/.catalog%2Fa/icon?elasticInternalOrigin=true';

describe('resolveConnectorTypeIcon', () => {
  it.each(['logoSlack', 'https://example.com/icon.svg', '//example.com/icon.svg'])(
    'preserves an explicit icon of %s',
    (iconUrl) => {
      expect(resolveConnectorTypeIcon({ actionTypeId, iconUrl, basePath })).toBe(iconUrl);
    }
  );

  it('encodes the identifier and prepends the Kibana base path to the route', () => {
    expect(resolveConnectorTypeIcon({ actionTypeId, basePath })).toBe(routeUrl);
  });

  it('prefers an in-tree icon to a classic registry entry', () => {
    const [inTreeId, inTreeIcon] = [...ConnectorIconsMap.entries()][0];
    const actionTypeRegistry: ResolveConnectorTypeIconParams['actionTypeRegistry'] = {
      has: () => true,
      get: () => ({ iconClass: 'logoSlack' }),
    };

    expect(resolveConnectorTypeIcon({ actionTypeId: inTreeId, actionTypeRegistry, basePath })).toBe(
      inTreeIcon
    );
  });

  it('returns undefined for a missing connector when the caller skips the route', () => {
    expect(
      resolveConnectorTypeIcon({ actionTypeId, basePath, includeRoute: false })
    ).toBeUndefined();
  });

  it('returns undefined when the route has already failed', () => {
    expect(
      resolveConnectorTypeIcon({
        actionTypeId,
        iconUrl: '/internal/actions/connector_types/.catalog%2Fa/icon',
        basePath,
        failedIcons: new Set([routeUrl]),
      })
    ).toBeUndefined();
  });
});
