/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IndicesPutIndexTemplateRequest } from '@elastic/elasticsearch/lib/api/types';
import type { MobilePlatform } from '../../../common/otel_data';
import {
  MOBILE_CRASH_GROUPS_INDEX_PATTERN,
  MOBILE_CRASH_GROUPS_INDEX_TEMPLATE_NAME,
  MOBILE_SESSIONS_VERSION,
} from '../../../common/sessions';
import { count, keyword, sessionsMetaOf } from './sessions_index';

export type MobileCrashGroupKind = 'crash' | 'anr' | 'hang';

/** One crash or freeze group of one mobile session, as the mobile summaries task writes it. */
export interface MobileCrashGroupDocument {
  session: { id: string };
  service: { name: string };
  fingerprint: string;
  kind: MobileCrashGroupKind;
  /** Some crash of the group is an EDOT iOS report, whose fingerprint changes with every build. */
  ios_report: boolean;
  /** Some crash of the group is a React Native JavaScript error. */
  javascript: boolean;
  /**
   * The latest crash's exception type. Not its message or frames: application text that the
   * documented summaries grant would expose without the raw logs' field-level security.
   */
  type: string | null;
  /** The session's crashes of the group; the times are when they happened. */
  count: number;
  first_time: string;
  last_time: string;
  /** When each crash happened, so a range counts only its own; one per millisecond. */
  times: string[];
  /** The latest crash's release and OS version: the ones that crashed. */
  release: string | null;
  os: { name: string | null; version: string | null };
  /**
   * The latest crash's device: its `model` identifier, the one the device filter matches as in the
   * session summaries, and its `model_name`, the name shown, else the identifier.
   */
  device: { model: string | null; model_name: string | null };
  /** The session's, as its summary has them, so the network and country filters apply alike. */
  network: { connection_type: string | null };
  geo: { country_iso: string | null };
  /** A random id per install, so it counts installs, a proxy for users. */
  app: { installation_id: string | null };
  environment: string | null;
  platform: MobilePlatform | null;
  /**
   * The screens the group's crashes happened on (`app.screen.name` at crash time). Mapped without a
   * `MOBILE_SESSIONS_VERSION` bump: a weekly index created before it doesn't map it
   * (`dynamic: false`), so the Crashes tab's screen filter finds nothing on that index until the
   * next weekly one (pre-release only).
   */
  screen_names: string[];
}

export const mobileCrashGroupsIndexMappings = {
  dynamic: false,
  properties: {
    session: { properties: { id: keyword } },
    service: { properties: { name: keyword } },
    fingerprint: keyword,
    kind: keyword,
    ios_report: { type: 'boolean' },
    javascript: { type: 'boolean' },
    type: keyword,
    count,
    first_time: { type: 'date' },
    last_time: { type: 'date' },
    times: { type: 'date' },
    release: keyword,
    os: { properties: { name: keyword, version: keyword } },
    device: { properties: { model: keyword, model_name: keyword } },
    network: { properties: { connection_type: keyword } },
    geo: { properties: { country_iso: keyword } },
    app: { properties: { installation_id: keyword } },
    environment: keyword,
    platform: keyword,
    screen_names: keyword,
  },
} as const;

export const mobileCrashGroupsIndexTemplate: IndicesPutIndexTemplateRequest = {
  name: MOBILE_CRASH_GROUPS_INDEX_TEMPLATE_NAME,
  index_patterns: [MOBILE_CRASH_GROUPS_INDEX_PATTERN],
  priority: 200,
  _meta: sessionsMetaOf(MOBILE_SESSIONS_VERSION),
  template: {
    settings: {
      'index.sort.field': ['last_time', 'session.id'],
      'index.sort.order': ['desc', 'asc'],
    },
    mappings: mobileCrashGroupsIndexMappings,
  },
};
