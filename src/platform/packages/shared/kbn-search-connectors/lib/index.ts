/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export * from './cancel_sync';
export * from './cancel_syncs';
export * from './collect_connector_stats';
export * from './create_connector';
export * from './create_connector_document';
export * from './create_connector_secret';
export * from './delete_connector';
export * from './delete_connector_secret';
export * from './fetch_connectors';
export * from './fetch_sync_jobs';
export * from './fetch_streaming_sync_job';
export * from './install_dead_letter_template';
export * from './generate_connector_name';
export * from './update_filtering';
export * from './update_filtering_draft';
export * from './update_native';
export * from './start_sync';
export * from './update_connector_api_key_id';
export * from './update_connector_configuration';
export * from './update_connector_index_name';
export * from './update_connector_name_and_description';
export * from './update_connector_scheduling';
export * from './update_connector_secret';
export * from './update_connector_service_type';
export * from './update_connector_status';

export { fetchConnectorTelemetry } from './connector_telemetry';
