/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

const PREFIX = 'xpack.securitySolution.agentBuilder.createRuleMigrationAttachment';

export const CARD_LABEL = i18n.translate(`${PREFIX}.label`, {
  defaultMessage: 'Create rule migration',
});
export const CARD_DESCRIPTION = i18n.translate(`${PREFIX}.description`, {
  defaultMessage:
    'Click "Create migration" to choose your SIEM, upload the rules export and any missing resources, then translate.',
});
export const CREATE_MIGRATION = i18n.translate(`${PREFIX}.createMigration`, {
  defaultMessage: 'Create migration',
});
export const CONTINUE_SETUP = i18n.translate(`${PREFIX}.continueSetup`, {
  defaultMessage: 'Continue setup',
});
export const MIGRATION_CREATED = i18n.translate(`${PREFIX}.migrationCreated`, {
  defaultMessage: 'Migration created. Click "Continue setup" to finish it.',
});
export const TRANSLATE = i18n.translate(`${PREFIX}.translate`, {
  defaultMessage: 'Translate',
});
export const RETRY_TRANSLATION = i18n.translate(`${PREFIX}.retryTranslation`, {
  defaultMessage: 'Retry translation',
});
export const TRANSLATE_DISABLED_REASON = i18n.translate(`${PREFIX}.translateDisabledReason`, {
  defaultMessage: 'Upload your rules first.',
});
export const MISSING_CAPABILITIES_TITLE = i18n.translate(`${PREFIX}.missingCapabilitiesTitle`, {
  defaultMessage: 'You can upload rules, but you need more privileges to translate them',
});
export const MISSING_CAPABILITIES_REASON = i18n.translate(`${PREFIX}.missingCapabilitiesReason`, {
  defaultMessage: 'Missing privileges to translate.',
});
export const MIGRATION_RUNNING = i18n.translate(`${PREFIX}.migrationRunning`, {
  defaultMessage:
    'This migration is already translating. Follow its progress in Automatic Migrations.',
});
export const MIGRATION_FINISHED = i18n.translate(`${PREFIX}.migrationFinished`, {
  defaultMessage:
    'This migration has finished translating. Review its rules in Automatic Migrations.',
});
export const OPEN_MIGRATION = i18n.translate(`${PREFIX}.openMigration`, {
  defaultMessage: 'Open in Automatic Migrations',
});
export const MIGRATION_NOT_FOUND = i18n.translate(`${PREFIX}.migrationNotFound`, {
  defaultMessage:
    'The migration created from this card no longer exists. You can create a new one.',
});
export const LOAD_MIGRATION_ERROR = i18n.translate(`${PREFIX}.loadMigrationError`, {
  defaultMessage: 'Could not load the migration created from this card.',
});
export const getTranslationStartedMessage = (migrationName: string) =>
  i18n.translate(`${PREFIX}.translationStartedMessage`, {
    defaultMessage:
      'I started translating the rule migration "{migrationName}". Poll its current status until it is finished',
    values: { migrationName },
  });
export const LINK_MIGRATION_ERROR = i18n.translate(`${PREFIX}.linkMigrationError`, {
  defaultMessage: 'The migration was created, but this card could not be linked to it.',
});
