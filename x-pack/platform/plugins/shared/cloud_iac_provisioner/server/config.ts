/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TypeOf } from '@kbn/config-schema';
import { schema } from '@kbn/config-schema';
import type { PluginConfigDescriptor } from '@kbn/core/server';

const tlsSchema = schema.object(
  {
    certificate: schema.maybe(schema.string()),
    key: schema.maybe(schema.string()),
    ca: schema.maybe(schema.string()),
  },
  {
    validate: ({ certificate, key }) => {
      if (Boolean(certificate) !== Boolean(key)) {
        return 'certificate and key must be set together';
      }
    },
  }
);

export const configSchema = schema.object({
  url: schema.maybe(schema.uri({ scheme: ['http', 'https'] })),
  tls: schema.maybe(tlsSchema),
});

export type CloudIacProvisionerConfig = TypeOf<typeof configSchema>;
export type CloudIacProvisionerTlsConfig = TypeOf<typeof tlsSchema>;

export const config: PluginConfigDescriptor<CloudIacProvisionerConfig> = {
  schema: configSchema,
  deprecations: ({ renameFromRoot }) => [
    renameFromRoot('xpack.fleet.iacProvisioner.api.url', 'xpack.cloudIacProvisioner.url', {
      level: 'warning',
    }),
    renameFromRoot(
      'xpack.fleet.iacProvisioner.api.tls.certificate',
      'xpack.cloudIacProvisioner.tls.certificate',
      { level: 'warning' }
    ),
    renameFromRoot('xpack.fleet.iacProvisioner.api.tls.key', 'xpack.cloudIacProvisioner.tls.key', {
      level: 'warning',
    }),
    renameFromRoot('xpack.fleet.iacProvisioner.api.tls.ca', 'xpack.cloudIacProvisioner.tls.ca', {
      level: 'warning',
    }),
  ],
};
