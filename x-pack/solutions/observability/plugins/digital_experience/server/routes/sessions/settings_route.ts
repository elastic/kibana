/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { forbidden, internal, isBoom } from '@hapi/boom';
import type { Logger, SavedObjectsClientContract } from '@kbn/core/server';
import { i18n } from '@kbn/i18n';
import type { TaskManagerStartContract } from '@kbn/task-manager-plugin/server';
import { lazySchema, z } from '@kbn/zod/v4';
import { DIGITAL_EXPERIENCE_API_PRIVILEGES } from '../../../common/feature';
import {
  SESSIONS_FREQUENCY_MAX_LENGTH,
  SESSIONS_MAX_CONCURRENCY,
  SESSIONS_MAX_RETENTION_DAYS,
  SESSIONS_MIN_RETENTION_DAYS,
  SESSIONS_RETENTION_TASK_ID,
  sameSessionsRetention,
  validateSessionsFrequency,
  type SessionsSettings,
  type SessionsSettingsResponse,
} from '../../../common/sessions';
import { describeError } from '../../lib/helpers/errors';
import { SESSIONS_SETTINGS_SO_TYPE, type SessionsSettingsAttributes } from '../../saved_objects';
import { configureFingerprintIngest } from '../../services/js_error_ingest';
import { canManageSessionsInAllSpaces } from '../../services/sessions/manage_sessions_privilege';
import { SESSIONS_PLATFORMS } from '../../services/sessions/sessions_platforms';
import { ensureSessionsRetentionTask } from '../../services/sessions/sessions_retention_task';
import {
  getSavedSessionsSettings,
  saveSessionsSettings,
  toEffectiveSessionsSettings,
} from '../../services/sessions/sessions_settings';
import { createDigitalExperienceServerRoute } from '../create_digital_experience_server_route';

export const SESSIONS_SETTINGS_ENDPOINT = 'GET /internal/digital_experience/sessions/settings';
export const SESSIONS_SETTINGS_UPDATE_ENDPOINT =
  'PUT /internal/digital_experience/sessions/settings';

const security = {
  // The privilege that manages sessions: their settings set what the summaries cost.
  authz: { requiredPrivileges: [DIGITAL_EXPERIENCE_API_PRIVILEGES.manageSessions] },
};

const SETTINGS_IN_ALL_SPACES_MESSAGE = i18n.translate(
  'xpack.digitalExperience.sessions.api.settingsInAllSpaces',
  {
    defaultMessage:
      'Reading or changing the session summaries settings requires the Manage session summaries privilege of Digital Experience in all spaces.',
  }
);

const RETENTION_TASK_FAILED_MESSAGE = i18n.translate(
  'xpack.digitalExperience.sessions.api.retentionTaskFailed',
  {
    defaultMessage:
      'Could not set up the task that deletes old sessions, so the settings were left as they were. Check that session summaries are set up, then try again.',
  }
);

/**
 * Runs the retention task now, so a period just changed, or retention just turned on, applies
 * instead of waiting out the hour. A running task, or none, reads it at its next run.
 */
const runRetentionSoon = async (
  taskManager: TaskManagerStartContract | undefined,
  logger: Logger
) => {
  if (!taskManager) {
    return;
  }
  try {
    await taskManager.runSoon(SESSIONS_RETENTION_TASK_ID);
  } catch (error) {
    logger.debug(`Could not run the sessions retention task right away: ${describeError(error)}`);
  }
};

/**
 * Runs every platform's task now, so each reads a changed frequency instead of waiting out the
 * previous one. A running task, or none when sessions aren't set up, reads it at its next run.
 */
const runSoon = async (taskManager: TaskManagerStartContract | undefined, logger: Logger) => {
  if (!taskManager) {
    return;
  }
  for (const { name, taskId } of SESSIONS_PLATFORMS) {
    try {
      await taskManager.runSoon(taskId);
    } catch (error) {
      logger.debug(`Could not run the ${name} sessions task right away: ${describeError(error)}`);
    }
  }
};

/** Saves the settings, and returns the effective ones from before and after. */
const changeSettings = async (
  client: SavedObjectsClientContract,
  defaults: SessionsSettings,
  body: SessionsSettingsAttributes
): Promise<{ before: SessionsSettings; after: SessionsSettings }> => {
  const before = toEffectiveSessionsSettings(defaults, await getSavedSessionsSettings(client));
  const after = toEffectiveSessionsSettings(defaults, await saveSessionsSettings(client, body));
  return { before, after };
};

const getSettingsRoute = createDigitalExperienceServerRoute({
  endpoint: SESSIONS_SETTINGS_ENDPOINT,
  options: { access: 'internal' },
  security,
  handler: async ({
    context,
    request,
    logger,
    sessionsSettingsDefaults,
    getSessionsServices,
  }): Promise<SessionsSettingsResponse> => {
    const { authz } = await getSessionsServices();
    // The settings serve every space, so they're only for those who manage sessions in all of them.
    if (!(await canManageSessionsInAllSpaces(authz, request))) {
      throw forbidden(SETTINGS_IN_ALL_SPACES_MESSAGE);
    }
    const { savedObjects, elasticsearch } = await context.core;
    // As the user, so the saved object privileges of the route's privilege apply, and are audited.
    const client = savedObjects.getClient({ includedHiddenTypes: [SESSIONS_SETTINGS_SO_TYPE] });
    const [saved, fingerprintIngest] = await Promise.all([
      getSavedSessionsSettings(client),
      configureFingerprintIngest(elasticsearch.client.asCurrentUser, 'status').catch((error) => {
        logger.warn(`Could not read browser error fingerprinting status: ${describeError(error)}`);
        return undefined;
      }),
    ]);
    return {
      fingerprintIngest,
      settings: toEffectiveSessionsSettings(sessionsSettingsDefaults, saved),
      defaults: sessionsSettingsDefaults,
    };
  },
});

const updateSettingsRoute = createDigitalExperienceServerRoute({
  endpoint: SESSIONS_SETTINGS_UPDATE_ENDPOINT,
  options: { access: 'internal' },
  security,
  params: lazySchema(() =>
    z.object({
      // Each setting left out follows kibana.yml.
      body: z
        .object({
          fingerprintIngest: z.boolean().optional(),
          frequency: z
            .string()
            .max(SESSIONS_FREQUENCY_MAX_LENGTH)
            .refine((value) => validateSessionsFrequency(value) === undefined, {
              message: 'must be a time value between 1s and 1h, such as 30s, 1m or 5m',
            })
            .optional(),
          concurrency: z.number().int().min(1).max(SESSIONS_MAX_CONCURRENCY).optional(),
          retention: z
            .object({
              enabled: z.boolean().optional(),
              periodDays: z
                .number()
                .int()
                .min(SESSIONS_MIN_RETENTION_DAYS)
                .max(SESSIONS_MAX_RETENTION_DAYS)
                .optional(),
            })
            .optional(),
        })
        // The route repository drops an empty body, so none saves none.
        .optional(),
    })
  ),
  handler: async ({
    context,
    request,
    params,
    sessionsSettingsDefaults: defaults,
    getSessionsServices,
    logger,
  }): Promise<SessionsSettingsResponse> => {
    const { savedObjects, elasticsearch, security: coreSecurity } = await context.core;
    const username = coreSecurity.authc.getCurrentUser()?.username ?? null;
    const audit = (outcome: 'success' | 'failure', message: string, error?: Error) =>
      coreSecurity.audit.logger.log({
        message,
        event: {
          action: 'digital_experience_sessions_settings_update',
          category: ['configuration'],
          type: ['change'],
          outcome,
        },
        ...(error ? { error: { code: error.name, message: error.message } } : {}),
      });
    const failedMessage = `Failed attempt by user [${username}] to change the Digital Experience session summaries settings`;

    const { taskManager, authz } = await getSessionsServices();
    // The settings serve every space, like turning sessions off.
    if (!(await canManageSessionsInAllSpaces(authz, request))) {
      const refused = forbidden(SETTINGS_IN_ALL_SPACES_MESSAGE);
      audit('failure', failedMessage, refused);
      throw refused;
    }

    const client = savedObjects.getClient({ includedHiddenTypes: [SESSIONS_SETTINGS_SO_TYPE] });
    // With every param optional, the route repository types them as optional too.
    const { fingerprintIngest, ...body } = params?.body ?? {};
    // Before the settings are saved, so a change that leaves sessions being deleted either has a
    // task to do it or fails saying so, rather than saving a period that nothing acts on. Any
    // change but turning it off counts: `kibana.yml` may have it on, which a period on its own
    // then leaves on, and a task that deletes nothing until someone does costs an idle hour.
    if (taskManager && body.retention && body.retention.enabled !== false) {
      await ensureSessionsRetentionTask({ taskManager, request }).catch((error: Error) => {
        logger.error(`Could not schedule the sessions retention task: ${describeError(error)}`);
        audit('failure', failedMessage, error);
        throw internal(RETENTION_TASK_FAILED_MESSAGE);
      });
    }
    if (fingerprintIngest !== undefined) {
      try {
        await configureFingerprintIngest(elasticsearch.client.asCurrentUser, fingerprintIngest);
      } catch (error) {
        audit('failure', failedMessage, error);
        if (isBoom(error)) throw error;
        logger.error(`Could not change browser error fingerprinting: ${describeError(error)}`);
        throw internal(
          i18n.translate('xpack.digitalExperience.sessions.api.pipelineFailed', {
            defaultMessage:
              'Could not update browser error fingerprinting. Check the Kibana server logs and try again.',
          })
        );
      }
    }
    const { before, after: settings } = await changeSettings(client, defaults, body).catch(
      (error: Error) => {
        audit('failure', failedMessage, error);
        throw error;
      }
    );
    const { frequency, concurrency } = settings;
    audit(
      'success',
      `User [${username}] changed the Digital Experience session summaries settings to frequency [${frequency}] and concurrency [${concurrency}]` +
        (fingerprintIngest === undefined
          ? ''
          : ` and browser error fingerprinting at ingest [${fingerprintIngest}]`)
    );
    logger.info(
      `Session summaries settings changed by [${username}]: frequency [${frequency}], concurrency [${concurrency}]`
    );
    if (frequency !== before.frequency) {
      await runSoon(taskManager, logger);
    }
    if (!sameSessionsRetention(settings.retention, before.retention)) {
      await runRetentionSoon(taskManager, logger);
    }
    return { settings, defaults, fingerprintIngest };
  },
});

/** The session summaries settings routes, keyed by endpoint. */
export const sessionsSettingsRouteRepository = {
  ...getSettingsRoute,
  ...updateSettingsRoute,
};
