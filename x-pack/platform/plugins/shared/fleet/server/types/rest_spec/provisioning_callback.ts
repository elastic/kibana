/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';

import {
  PROVISIONING_CALLBACK_PROVIDERS,
  isProvisioningCallbackProvider,
} from '../../../common/types/models/provisioning_callback';

import { provisioningCallbackReportSchema } from './provisioning_callback_providers';

const CloudProviderSchema = schema.oneOf([
  schema.literal('aws'),
  schema.literal('azure'),
  schema.literal('gcp'),
]);

/** A cloud provider this Kibana can receive a callback for. */
const ProvisioningCallbackProviderSchema = schema.oneOf(
  [schema.literal('aws'), schema.literal('azure'), schema.literal('gcp')],
  {
    validate: (value) =>
      isProvisioningCallbackProvider(value)
        ? undefined
        : `provisioning callbacks are supported for: ${PROVISIONING_CALLBACK_PROVIDERS.join(', ')}`,
    meta: { description: 'Cloud provider of the deployment that will report back.' },
  }
);

const CallbackIdParamsSchema = schema.object({
  callbackId: schema.string({
    minLength: 1,
    maxLength: 128,
    meta: { description: 'ID of the callback record, as issued to the launched deployment.' },
  }),
});

const ProvisioningCallbackStatusSchema = schema.oneOf(
  [
    schema.literal('pending'),
    schema.literal('receiving'),
    schema.literal('received'),
    schema.literal('cancelled'),
  ],
  {
    meta: {
      description:
        'State of the callback record. `pending`: waiting for the deployment. `receiving`: a report is being applied. `received`: values stored and the identity exists. `cancelled`: the form stopped waiting and the token is refused.',
    },
  }
);

export const CloudConnectorCallbackItemSchema = schema.object({
  id: schema.string(),
  provider: CloudProviderSchema,
  status: ProvisioningCallbackStatusSchema,
  created_at: schema.string(),
  created_by: schema.maybe(schema.string()),
  space_id: schema.maybe(schema.string()),
  expires_at: schema.string(),
  received_at: schema.maybe(schema.string()),
  role_arn: schema.maybe(schema.string()),
  stack_arn: schema.maybe(schema.string()),
  connector_name: schema.maybe(schema.string()),
  account_type: schema.maybe(
    schema.oneOf([schema.literal('single-account'), schema.literal('organization-account')])
  ),
  iac_key: schema.maybe(schema.nullable(schema.string())),
  iac_blueprint_id: schema.maybe(schema.nullable(schema.string())),
  iac_blueprint_version: schema.maybe(schema.nullable(schema.string())),
  cloud_connector_id: schema.maybe(schema.string()),
});

export const GetProvisioningCallbackAvailabilityResponseSchema = schema.object({
  available: schema.boolean(),
  kibana_url: schema.maybe(schema.string()),
  reason: schema.maybe(schema.string()),
});

export const CreateProvisioningCallbackRequestSchema = {
  body: schema.object({
    provider: ProvisioningCallbackProviderSchema,
    // Telemetry only: where the launch came from. Never stored on the record.
    surface: schema.maybe(
      schema.oneOf([schema.literal('onboarding'), schema.literal('package_policy_editor')])
    ),
    connector_name: schema.maybe(
      schema.string({
        minLength: 1,
        maxLength: 255,
        meta: { description: 'Name of the cloud connector the report creates.' },
      })
    ),
    account_type: schema.maybe(
      schema.oneOf([schema.literal('single-account'), schema.literal('organization-account')])
    ),
    // Same limits as the cloud connector fields these are copied to.
    iac_key: schema.maybe(
      schema.nullable(
        schema.string({
          minLength: 1,
          maxLength: 512,
          meta: { description: 'Digest of the rendered template, stored on the cloud connector.' },
        })
      )
    ),
    iac_blueprint_id: schema.maybe(
      schema.nullable(schema.string({ minLength: 1, maxLength: 255 }))
    ),
    iac_blueprint_version: schema.maybe(
      schema.nullable(schema.string({ minLength: 1, maxLength: 64 }))
    ),
    cloud_connector_id: schema.maybe(
      schema.savedObjectId.warn({
        minLength: 1,
        label: 'fleet.iac_provisioner.callbacks.create.cloud_connector_id',
        meta: {
          description:
            'For a stack update: the cloud connector whose stack is being updated. The report records the template details on it instead of creating a cloud connector.',
        },
      })
    ),
  }),
};

export const CreateProvisioningCallbackResponseSchema = schema.object({
  item: CloudConnectorCallbackItemSchema,
  token: schema.string({
    meta: {
      description:
        'The token the deployment presents to report to this record, in the `x-elastic-callback-token` header. Not an Elasticsearch credential. Returned exactly once; only its hash is kept.',
    },
  }),
});

export const GetProvisioningCallbackRequestSchema = {
  params: CallbackIdParamsSchema,
};

export const GetProvisioningCallbackResponseSchema = schema.object({
  item: CloudConnectorCallbackItemSchema,
});

export const DeleteProvisioningCallbackRequestSchema = {
  params: CallbackIdParamsSchema,
};

export const DeleteProvisioningCallbackResponseSchema = schema.object({
  item: CloudConnectorCallbackItemSchema,
});

export const ReceiveProvisioningCallbackRequestSchema = {
  params: CallbackIdParamsSchema,
  body: provisioningCallbackReportSchema(),
};

export const ReceiveProvisioningCallbackResponseSchema = schema.object({
  status: ProvisioningCallbackStatusSchema,
});
