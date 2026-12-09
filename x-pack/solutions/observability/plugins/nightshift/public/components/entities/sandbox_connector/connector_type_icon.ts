/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IconType } from '@elastic/eui';
import { ConnectorIconsMap } from '@kbn/connector-specs/icons';
import type { TriggersAndActionsUIPublicPluginStart } from '@kbn/triggers-actions-ui-plugin/public';
import { SCAN_SOURCE_BY_CONNECTOR_TYPE } from '@kbn/nightshift-investigations-plugin/common';

type ActionTypeRegistry = TriggersAndActionsUIPublicPluginStart['actionTypeRegistry'];

export const getConnectorTypeIcon = (
  typeId: string,
  registry: Pick<ActionTypeRegistry, 'has' | 'get'> | undefined
): IconType =>
  ConnectorIconsMap.get(typeId) ??
  (registry?.has(typeId) ? registry.get(typeId).iconClass : undefined) ??
  'plugs';

const CONNECTOR_TYPE_OF_SOURCE = new Map<string, string>(
  Object.entries(SCAN_SOURCE_BY_CONNECTOR_TYPE).map(([type, source]) => [source, type])
);

/** The data scan has no connector type: its source is the cluster itself. */
const ICON_OF_SOURCE: Readonly<Record<string, IconType>> = {
  elasticsearch: 'logoElasticsearch',
};

/** A scanned source's own logo (github, pagerduty, rootly), from its connector type. */
export const scanSourceIcon = (source: string): IconType =>
  ICON_OF_SOURCE[source] ??
  getConnectorTypeIcon(CONNECTOR_TYPE_OF_SOURCE.get(source) ?? source, undefined);
