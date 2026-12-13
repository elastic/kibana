/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { conflict, forbidden } from '@hapi/boom';
import type { estypes } from '@elastic/elasticsearch';
import type { ElasticsearchClient } from '@kbn/core/server';
import { i18n } from '@kbn/i18n';
import { EVENT_EXCEPTION } from '../../common/otel_data';
import { jsErrorPipeline } from './js_error_pipeline';

const LOGS_HOOK = 'logs@custom';
const PIPELINE = 'digital-experience-browser-error-fingerprint';
const processor = {
  pipeline: {
    name: PIPELINE,
    tag: PIPELINE,
    if: `ctx.event_name == '${EVENT_EXCEPTION}' && ctx._index.contains('.otel-') &&
      (ctx._index.startsWith('logs-') || ctx._index.startsWith('.ds-logs-'))`,
    ignore_missing_pipeline: true,
    ignore_failure: true,
  },
} satisfies estypes.IngestProcessorContainer;

const isFingerprintProcessor = (entry: estypes.IngestProcessorContainer) =>
  entry?.pipeline?.name === PIPELINE && entry.pipeline.tag === PIPELINE;

const pipelineConflict = () =>
  conflict(
    i18n.translate('xpack.digitalExperience.sessions.api.pipelineConflict', {
      defaultMessage:
        'Cannot safely update the ingest pipelines. Check that logs@custom exists, has a version and is not managed.',
    })
  );

/** The hook itself is the setting, so turning it off survives session setup and Kibana restarts. */
export const configureFingerprintIngest = async (
  client: ElasticsearchClient,
  action: 'status' | boolean
): Promise<boolean | undefined> => {
  const privileges = await client.security.hasPrivileges({ cluster: ['manage_pipeline'] });
  if (!privileges.has_all_requested) {
    if (action === 'status') return;
    throw forbidden(
      i18n.translate('xpack.digitalExperience.sessions.api.pipelinePrivilege', {
        defaultMessage:
          'Changing browser error fingerprinting requires the manage_pipeline cluster privilege.',
      })
    );
  }

  const pipelines = await client.ingest.getPipeline(
    { id: `${LOGS_HOOK},${PIPELINE}` },
    { ignore: [404] }
  );
  const hook = pipelines[LOGS_HOOK];
  const child = pipelines[PIPELINE];
  // Elasticsearch supports conditional updates but not create-only writes to a shared hook.
  const processors = hook?.processors ?? [];
  if (
    hook?.version === undefined ||
    hook._meta?.managed === true ||
    (child && child._meta?.managed_by !== 'digital_experience') ||
    processors.some((entry) => entry?.pipeline?.name === PIPELINE && !isFingerprintProcessor(entry))
  ) {
    if (action === 'status') return;
    throw pipelineConflict();
  }
  const attached = processors.some(isFingerprintProcessor);
  if (action === 'status') return attached && Boolean(child);

  const enabled = action;
  if (enabled && !child) {
    await client.ingest.putPipeline({ id: PIPELINE, ...jsErrorPipeline });
  }
  if (enabled !== attached) {
    // Keep the customer's processors and settings. Elasticsearch increments the version on update.
    await client.ingest.putPipeline({
      id: LOGS_HOOK,
      if_version: hook.version,
      description: hook.description,
      _meta: hook._meta,
      on_failure: hook.on_failure,
      deprecated: hook.deprecated,
      field_access_pattern: hook.field_access_pattern,
      processors: enabled
        ? [...processors, processor]
        : processors.filter((entry) => !isFingerprintProcessor(entry)),
    });
  }
  return enabled;
};
