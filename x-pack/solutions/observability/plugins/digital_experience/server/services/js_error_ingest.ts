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
        'Cannot safely update the existing ingest pipelines. Check logs@custom and its version.',
    })
  );

/** The hook itself is the setting, so turning it off survives session setup and Kibana restarts. */
export const configureFingerprintIngest = async (
  client: ElasticsearchClient,
  action: 'status' | 'setup' | boolean
): Promise<boolean | undefined> => {
  const privileges = await client.security.hasPrivileges({ cluster: ['manage_pipeline'] });
  if (!privileges.has_all_requested) {
    if (typeof action !== 'boolean') return;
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
  // Session setup never edits an existing shared hook or reverses an explicit opt-out.
  if (action === 'setup' && (hook || child)) return;

  const processors = hook?.processors ?? [];
  const attached = processors.some(isFingerprintProcessor);
  if (
    (child && child._meta?.managed_by !== 'digital_experience') ||
    (hook && (hook.version === undefined || hook._meta?.managed === true)) ||
    processors.some((entry) => entry?.pipeline?.name === PIPELINE && !isFingerprintProcessor(entry))
  ) {
    if (action === 'status') return;
    throw pipelineConflict();
  }
  if (action === 'status') return attached && Boolean(child);

  const enabled = action !== false;
  if (enabled && !child) {
    await client.ingest.putPipeline({ id: PIPELINE, ...jsErrorPipeline });
    // if_version only protects updates. Recheck an absent hook after installing the child.
    if (!hook) {
      const current = await client.ingest.getPipeline({ id: LOGS_HOOK }, { ignore: [404] });
      if (current[LOGS_HOOK]) throw pipelineConflict();
    }
  }
  if (enabled !== attached) {
    // Keep the customer's processors and settings. Elasticsearch increments the version on update.
    await client.ingest.putPipeline({
      id: LOGS_HOOK,
      ...(hook
        ? {
            if_version: hook.version,
            description: hook.description,
            _meta: hook._meta,
            on_failure: hook.on_failure,
            deprecated: hook.deprecated,
            field_access_pattern: hook.field_access_pattern,
          }
        : { version: 1 }),
      processors: enabled
        ? [...processors, processor]
        : processors.filter((entry) => !isFingerprintProcessor(entry)),
    });
  }
  return enabled;
};
