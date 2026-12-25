/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AwsIdentityFederationOptions } from '@kbn/connector-specs/src/lib/serialize_connector_spec';
import type { ActionsClientContext } from '../../../../../actions_client';
import type { ActionsConfigurationUtilities } from '../../../../../actions_config';

export interface GetConnectorSpecParams {
  context: ActionsClientContext;
  id: string;
  specVersion?: string;
  /** Defaults to the utilities held by the action type registry. */
  configurationUtilities?: ActionsConfigurationUtilities;
  /** Omitted: the aws_identity_federation auth type is offered without a setup link. */
  awsIdentityFederation?: AwsIdentityFederationOptions;
}
