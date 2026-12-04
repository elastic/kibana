/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { TEXT_FILE_MIME_BY_EXTENSION } from '@kbn/agent-builder-common/attachments';
import type { ExperimentalFeatures } from '../../../../../common';
import {
  SIEM_RULE_MIGRATION_QRADAR_RULES_PATH,
  SIEM_RULE_MIGRATION_SENTINEL_RULES_PATH,
} from '../../../../../common/siem_migrations/constants';

/**
 * Single gate for chat create and chat resource upload: both tools, the create skill and every
 * prompt addition. Requires both vendor imports, so their routes are always registered
 * (server/lib/siem_migrations/rules/api/index.ts) and prompts can name both vendors statically.
 */
export const isRuleMigrationChatCreateEnabled = (ff: ExperimentalFeatures): boolean =>
  !ff.siemMigrationsDisabled &&
  ff.siemRuleMigrationsAgentBuilderEnabled &&
  ff.sentinelRulesMigration &&
  ff.qradarRulesMigration;

export const CHAT_CREATE_VENDORS = ['microsoft-sentinel', 'qradar'] as const;
export type ChatCreateVendor = (typeof CHAT_CREATE_VENDORS)[number];

/** Rules export each vendor needs, and the route its rules are added to. */
export const RULES_FILE_BY_VENDOR = {
  'microsoft-sentinel': {
    mimeType: TEXT_FILE_MIME_BY_EXTENSION.json,
    path: SIEM_RULE_MIGRATION_SENTINEL_RULES_PATH,
  },
  qradar: {
    mimeType: TEXT_FILE_MIME_BY_EXTENSION.xml,
    path: SIEM_RULE_MIGRATION_QRADAR_RULES_PATH,
  },
} as const satisfies Record<ChatCreateVendor, { mimeType: string; path: string }>;

export const RESOURCE_FILE_KINDS = ['watchlist', 'reference_set', 'mitre_mappings'] as const;
export type ResourceFileKind = (typeof RESOURCE_FILE_KINDS)[number];

/** Vendor a resource file kind belongs to; the add tool refuses a kind of another vendor. */
export const RESOURCE_KIND_VENDOR = {
  watchlist: 'microsoft-sentinel',
  reference_set: 'qradar',
  mitre_mappings: 'qradar',
} as const satisfies Record<ResourceFileKind, ChatCreateVendor>;
