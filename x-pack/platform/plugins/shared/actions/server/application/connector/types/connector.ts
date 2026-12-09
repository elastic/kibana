/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StoredAcl } from '@kbn/ols';
import type { TypeOf } from '@kbn/config-schema';
import type { connectorSchema, connectorWithExtraFindDataSchema } from '../schemas';

type ConnectorSchemaType = TypeOf<typeof connectorSchema>;
type ConnectorWithExtraFindDataSchema = TypeOf<typeof connectorWithExtraFindDataSchema>;

export interface Connector {
  id: ConnectorSchemaType['id'];
  actionTypeId: ConnectorSchemaType['actionTypeId'];
  name: ConnectorSchemaType['name'];
  isMissingSecrets?: ConnectorSchemaType['isMissingSecrets'];
  config?: ConnectorSchemaType['config'];
  isPreconfigured: ConnectorSchemaType['isPreconfigured'];
  isDeprecated: ConnectorSchemaType['isDeprecated'];
  isSystemAction: ConnectorSchemaType['isSystemAction'];
  isConnectorTypeDeprecated: ConnectorSchemaType['isConnectorTypeDeprecated'];
  authMode?: ConnectorSchemaType['authMode'];
  isInboundEventsEnabled?: boolean;
  isOutboundActionsEnabled?: boolean;
  specVersion?: ConnectorSchemaType['specVersion'];
}

export interface ConnectorWithExtraFindData extends Connector {
  referencedByCount: ConnectorWithExtraFindDataSchema['referencedByCount'];
}

/**
 * A connector next to the ACL of its Saved Object, for system callers that apply object-level
 * security themselves. In-memory connectors have no ACL.
 */
export interface ConnectorWithAcl {
  connector: ConnectorWithExtraFindData;
  acl?: StoredAcl;
}
