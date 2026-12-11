/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Scout reuses one Elasticsearch role name per worker; keep one SAML role per spec file. */
export const INTEGRATION_API_BASE_PATH = 'api/automatic_import/integrations';

export const SHARED_INTEGRATION_ID = 'scout_integration_shared';

export const NON_EXISTENT_INTEGRATION_ID = 'non_existent_scout_test_id';

export const DATA_STREAMS_INTEGRATION_ID = 'scout_ds_test_integration';

/** Dedicated integration for manager happy-path data stream flow (upload → rejected edits → delete). */
// Unique per run, so runs against a shared server don't overwrite or delete each other's fixtures.
const RUN_ID = Math.random().toString(36).slice(2, 10);

export const MANAGER_DS_FLOW_INTEGRATION_ID = `scout_ds_manager_flow_${RUN_ID}`;

export const MANAGER_DS_FLOW_DATA_STREAM_ID = 'scout_ds_manager_flow_ds';

/** Integration with a seeded, completed data stream for saving field type and pipeline edits. */
export const EDITS_INTEGRATION_ID = `scout_ds_edits_${RUN_ID}`;

export const EDITS_DATA_STREAM_ID = 'scout_ds_edits_ds';

/** Integration that gets approved before a breaking pipeline edit is saved. */
export const APPROVED_EDITS_INTEGRATION_ID = `scout_ds_approved_edits_${RUN_ID}`;

export const dataStreamsApiBasePath = (integrationId: string): string =>
  `api/automatic_import/integrations/${integrationId}/data_streams`;

/** Normalizes Scout HTTP error bodies (Boom/wrapped) for substring assertions */
export const scoutApiErrorText = (body: unknown): string => {
  if (body == null) {
    return '';
  }
  if (typeof body === 'string') {
    return body;
  }
  if (typeof body === 'object' && body !== null && 'message' in body) {
    const msg = (body as { message: unknown }).message;
    if (typeof msg === 'string') {
      return msg;
    }
  }
  try {
    return JSON.stringify(body);
  } catch {
    return String(body);
  }
};
