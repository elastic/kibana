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
  it('encodes the identifier and prepends the Kibana base path to the route', () => {
    expect(resolveConnectorTypeIcon({ actionTypeId, basePath })).toBe(routeUrl);
  });

  it('prefers a bundled icon to a classic registry entry', () => {
    const [bundledId, bundledIcon] = [...ConnectorIconsMap.entries()][0];
    const actionTypeRegistry: ResolveConnectorTypeIconParams['actionTypeRegistry'] = {
      has: () => true,
      get: () => ({ iconClass: 'logoSlack' }),
    };

    expect(
      resolveConnectorTypeIcon({ actionTypeId: bundledId, actionTypeRegistry, basePath })
    ).toBe(bundledIcon);
  });

  it.each([
    ['.ssf', 'key'],
    ['.inboundWebhook', 'plugs'],
  ])('uses the bundled spec icon for %s before trying the catalog route', (id, icon) => {
    expect(resolveConnectorTypeIcon({ actionTypeId: id, basePath })).toBe(icon);
  });

  it('returns undefined for an unregistered connector when the caller omits the base path', () => {
    const actionTypeRegistry = { has: () => false, get: jest.fn() };
    expect(resolveConnectorTypeIcon({ actionTypeId, actionTypeRegistry })).toBeUndefined();
    expect(actionTypeRegistry.get).not.toHaveBeenCalled();
  });

  it('returns undefined when the catalog route has no base path', () => {
    expect(resolveConnectorTypeIcon({ actionTypeId })).toBeUndefined();
  });
});
