/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import deepmerge from 'deepmerge';
import ossRootTelemetrySchema from '@kbn/telemetry-plugin/schema/oss_root.json';
import ossPluginsTelemetrySchema from '@kbn/telemetry-plugin/schema/oss_plugins.json';
import ossPlatformTelemetrySchema from '@kbn/telemetry-plugin/schema/oss_platform.json';
import ossPackagesTelemetrySchema from '@kbn/telemetry-plugin/schema/kbn_packages.json';
import { assertTelemetryPayload } from '@kbn/telemetry-tools';
import xpackRootTelemetrySchema from '../../../../schema/xpack_root.json';
import monitoringRootTelemetrySchema from '../../../../schema/xpack_monitoring.json';
import xpackPluginsTelemetrySchema from '../../../../schema/xpack_plugins.json';
import xpackPlatformTelemetrySchema from '../../../../schema/xpack_platform.json';
// BOOKMARK - List of Kibana Solutions
import xpackObservabilityTelemetrySchema from '../../../../schema/xpack_observability.json';
import xpackSearchTelemetrySchema from '../../../../schema/xpack_search.json';
import xpackSecurityTelemetrySchema from '../../../../schema/xpack_security.json';
import xpackChatTelemetrySchema from '../../../../schema/xpack_chat.json';

type TelemetrySchema = Parameters<typeof assertTelemetryPayload>[0];
type TelemetrySchemaObject = TelemetrySchema['root'];

const root = deepmerge(ossRootTelemetrySchema, xpackRootTelemetrySchema) as TelemetrySchemaObject;

// Merging root to monitoring because `kibana` may be passed in some cases for old collection methods reporting to a newer monitoring cluster
const monitoringRoot = deepmerge(
  root,
  // It's nested because of the way it's collected and declared
  monitoringRootTelemetrySchema.properties.monitoringTelemetry.properties.stats.items
) as TelemetrySchemaObject;

const plugins = (
  [
    ossPluginsTelemetrySchema,
    ossPackagesTelemetrySchema,
    ossPlatformTelemetrySchema,
    xpackPluginsTelemetrySchema,
    xpackPlatformTelemetrySchema,
    xpackObservabilityTelemetrySchema,
    xpackSearchTelemetrySchema,
    xpackSecurityTelemetrySchema,
    xpackChatTelemetrySchema,
  ] as TelemetrySchemaObject[]
).reduce((merged, schema) => deepmerge(merged, schema));

const assertMatchesSchema = (schema: TelemetrySchema, stats: unknown): void => {
  try {
    assertTelemetryPayload(schema, stats);
  } catch (err) {
    err.message = `The telemetry schemas are out-of-date. Please define the schema of your collector and run "node scripts/telemetry_check --fix" to update them: ${err.message}`;
    throw err;
  }
};

/** Throws when the usage of the local cluster does not match the telemetry schemas. */
export const assertLocalStatsMatchSchema = (stats: unknown): void =>
  assertMatchesSchema({ root, plugins }, stats);

/** Throws when the usage of a monitored cluster does not match the telemetry schemas. */
export const assertMonitoringStatsMatchSchema = (stats: unknown): void =>
  assertMatchesSchema({ root: monitoringRoot, plugins }, stats);
