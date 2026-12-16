/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { omit } from 'lodash';
import {
  buildStateNotificationId,
  buildTimeseriesNotificationId,
} from '../../common/notification_id';
import {
  notificationReadSchema,
  notificationWriteSchema,
  SEVERITY,
  SEVERITIES,
} from '../../common/notification_schema';
import {
  isRegisteredNotificationRef,
  NOTIFICATION_TYPES,
} from '../../common/notification_registry_utils';
import { bold, richTitle } from '../../common/rich_title';
import type { Cta, Notification, Severity } from '../../common/types';

type RichTitle = ReturnType<typeof richTitle>;

const SECOND = 1000;

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

const INFERENCE_ENDPOINTS_CTA: Cta = {
  link: '/app/management/data/inference_endpoints',
  linkText: 'Manage inference endpoints',
  locator: { id: 'SEARCH_INFERENCE_ENDPOINTS' },
};

/** Link-only CTA. A locator would replace the per-model search query. */
const modelLifecycleCta = (searchQuery: string): Cta => ({
  link: `/app/management/modelManagement/elastic_inference_service?q=${searchQuery}`,
  linkText: 'View model',
});

interface StateFixture {
  entity: string;
  state: string;
  title: string;
  severity: Severity;
  age: number;
  cta?: Cta;
  sender?: Notification['sender'];
}

const modelStatus = (fixture: StateFixture): Notification => {
  const { namespace, type } = NOTIFICATION_TYPES.inference.modelStatus;
  const { entity, state, title, severity, age, cta, sender } = fixture;
  return {
    '@timestamp': ago(age),
    notification_id: buildStateNotificationId({
      namespace,
      type,
      entity,
      state,
    }),
    namespace,
    type,
    title,
    severity,
    ...(cta && { cta }),
    ...(sender && { sender }),
  };
};

const SECURITY_CASE_NAME = 'dec-1-incident';
const SECURITY_CASE_ID = '88097810-f706-41d2-aaae-120afff2ff17';
const TEST_USER_UID = 'u_EWATCHX9oIEsmcXj8aA1FkcaY3DE-XEpsiGTjrR2PmM_0';
const NOTIFIED_PETE_UID = 'u_AbFGoTkJdUSTvej5vxWddBwcnj8kWFzxj9CvK1Yymus_0';
const NOTIFIED_USER_UID = 'u_aDvfj1o3-VnEwDoE47bRsYlRcpvsiymjaozvjhfqIFo_0';

type CaseNotificationType = 'assignment' | 'unassignment' | 'mention';

/**
 * One document addressed to several users: `profile_uid` is a keyword, so each recipient's `term`
 * filter matches it. The row renders `<sender> <title>`, so the title is a phrase that follows
 * the sender's name, with the case name in bold. `test_user` has an uploaded profile image, which the avatar should show.
 */
const caseEvent = (
  type: CaseNotificationType,
  event: string,
  title: RichTitle,
  age: number
): Notification => {
  const { namespace } = NOTIFICATION_TYPES.cases[type];
  const epochMs = Date.now() - age;
  return {
    '@timestamp': new Date(epochMs).toISOString(),
    notification_id: buildTimeseriesNotificationId({
      namespace,
      type,
      event,
      epochMs,
    }),
    event_timestamp: new Date(epochMs).toISOString(),
    namespace,
    type,
    ...title,
    severity: SEVERITY.info,
    sender: { id: TEST_USER_UID, name: 'Test User' },
    profile_uid: [NOTIFIED_PETE_UID, NOTIFIED_USER_UID],
    cta: {
      link: `/app/security/cases/${SECURITY_CASE_ID}`,
      linkText: 'View case',
    },
  };
};


/** Privilege-gated test types. No `profile_uid`, so everyone holding the privilege sees them. */
const gatedBroadcast = (
  type: 'endpointAdmin' | 'mlAdmin',
  title: string,
  age: number,
  profileUid?: string[]
): Notification => {
  const ref = NOTIFICATION_TYPES.inference[type];
  return {
    '@timestamp': ago(age),
    notification_id: buildStateNotificationId({
      namespace: ref.namespace,
      type: ref.type,
      entity: title.toLowerCase().replace(/\W+/g, '-'),
      state: 'active',
    }),
    namespace: ref.namespace,
    type: ref.type,
    title,
    severity: SEVERITY.warning,
    ...(profileUid && { profile_uid: profileUid }),
  };
};

/**
 * One fixture per registered type, plus extra model-status copies for severity, content shape,
 * and collapse history. Ages stay within the last minute so a read horizon stamped when the bell
 * was last opened still leaves the chunk unread.
 */
const REGISTERED_FIXTURES: Notification[] = [
  modelStatus({
    entity: 'elser-v2',
    state: 'deprecated',
    title: 'ELSER v2 is deprecated',
    severity: SEVERITY.warning,
    age: 2 * SECOND,
    cta: INFERENCE_ENDPOINTS_CTA,
    sender: { id: 'inference.lifecycle', name: 'Model lifecycle' },
  }),
  // A second, older copy of the id above: the list route collapses on `notification_id` and
  // returns only this group's newest copy, so the seed should contain a group with history.
  modelStatus({
    entity: 'elser-v2',
    state: 'deprecated',
    title: 'ELSER v2 is deprecated (earlier copy)',
    severity: SEVERITY.info,
    age: 30 * SECOND,
  }),
  modelStatus({
    entity: 'e5-small-multilingual',
    state: 'eol',
    title: 'e5-small-multilingual has reached end of life',
    severity: SEVERITY.critical,
    age: 4 * SECOND,
    cta: INFERENCE_ENDPOINTS_CTA,
  }),
  modelStatus({
    entity: 'rerank-v1',
    state: 'preview',
    title: 'Reranking is available in preview',
    severity: SEVERITY.info,
    age: 6 * SECOND,
  }),
  modelStatus({
    entity: 'my-openai-gpt4',
    state: 'deprecated',
    title: 'my-openai-gpt4 points at a deprecated provider model',
    severity: SEVERITY.error,
    age: 8 * SECOND,
    cta: INFERENCE_ENDPOINTS_CTA,
  }),
  // Deliberately long, to exercise truncation and wrapping in the bell flyout.
  modelStatus({
    entity: 'multilingual-e5-large-with-a-deliberately-long-endpoint-identifier',
    state: 'deprecated',
    title:
      'multilingual-e5-large-with-a-deliberately-long-endpoint-identifier is deprecated and scheduled for removal',
    severity: SEVERITY.warning,
    age: 10 * SECOND,
  }),
  gatedBroadcast('endpointAdmin', 'Inference endpoint quota is nearly exhausted', 28 * SECOND),
  gatedBroadcast('mlAdmin', 'Anomaly detection job memory limit reached', 30 * SECOND),
  // Addressed to a user: still hidden from them unless they hold the privilege.
  gatedBroadcast('mlAdmin', 'A trained model needs your review', 32 * SECOND, [NOTIFIED_USER_UID]),
  caseEvent(
    'assignment',
    'caseAssigned',
    richTitle`assigned you to a security case ${bold(SECURITY_CASE_NAME)}`,
    12 * SECOND
  ),
  caseEvent(
    'unassignment',
    'caseUnassigned',
    richTitle`unassigned you from a security case ${bold(SECURITY_CASE_NAME)}`,
    14 * SECOND
  ),
  caseEvent(
    'mention',
    'caseMentioned',
    richTitle`mentioned you in a security case ${bold(SECURITY_CASE_NAME)}`,
    16 * SECOND
  ),
];

/**
 * Types no plugin has registered yet. `notificationWriteSchema` rejects these, so no producer
 * can currently create them — they are seeded raw to exercise the read path and the UI against
 * a mixed-namespace feed, and against a `timeseries` id, which the registry has no example of.
 */
const UNREGISTERED_FIXTURES: Notification[] = [
  {
    '@timestamp': ago(18 * SECOND),
    notification_id: buildStateNotificationId({
      namespace: 'cloud',
      type: 'maintenance',
      entity: 'aws-us-east-1',
      state: 'scheduled',
    }),
    namespace: 'cloud',
    type: 'maintenance',
    title: 'Scheduled maintenance for aws-us-east-1',
    severity: SEVERITY.info,
  },
  {
    '@timestamp': ago(20 * SECOND),
    notification_id: buildStateNotificationId({
      namespace: 'alerts',
      type: 'ruleStatus',
      entity: 'rule-4f2a',
      state: 'failing',
    }),
    namespace: 'alerts',
    type: 'ruleStatus',
    title: 'Rule "Disk usage above 90%" is failing',
    severity: SEVERITY.error,
    cta: {
      link: '/app/management/insightsAndAlerting/triggersActions/rules',
      linkText: 'View rule',
    },
  },
  {
    '@timestamp': ago(22 * SECOND),
    notification_id: buildStateNotificationId({
      namespace: 'reporting',
      type: 'reportStatus',
      entity: 'report-9c31',
      state: 'completed',
    }),
    namespace: 'reporting',
    type: 'reportStatus',
    title: 'Your PDF report is ready',
    severity: SEVERITY.info,
    cta: {
      link: '/app/management/insightsAndAlerting/reporting',
      linkText: 'Download report',
    },
  },
  {
    '@timestamp': ago(24 * SECOND),
    notification_id: buildStateNotificationId({
      namespace: 'cases',
      type: 'caseInvite',
      entity: '88097810-f706-41d2-aaae-120afff2ff17',
      state: 'invited',
    }),
    namespace: 'cases',
    type: 'caseInvite',
    ...richTitle`invited you to case ${bold(SECURITY_CASE_NAME)}`,
    severity: SEVERITY.info,
    sender: { id: 'admin', name: 'Admin User' },
    cta: {
      link: '/app/security/cases/88097810-f706-41d2-aaae-120afff2ff17',
      linkText: 'View case',
    },
  },
  {
    '@timestamp': ago(26 * SECOND),
    notification_id: buildTimeseriesNotificationId({
      namespace: 'alerts',
      type: 'ruleTriggered',
      event: 'diskUsage',
      epochMs: Date.now() - 26 * SECOND,
    }),
    event_timestamp: ago(26 * SECOND),
    namespace: 'alerts',
    type: 'ruleTriggered',
    title: 'Disk usage above 90% on node-2',
    severity: SEVERITY.critical,
  },
];

export interface ChunkOptions {
  includeUnregistered: boolean;
}

/** The one-shot seed: a spread of severities, ages, content shapes and id kinds. */
export const buildChunk = ({ includeUnregistered }: ChunkOptions): Notification[] => [
  ...REGISTERED_FIXTURES,
  ...(includeUnregistered ? UNREGISTERED_FIXTURES : []),
];

/**
 * One notification for a cadence tick. Every third tick re-pushes an id already in the chunk
 * instead of minting a new one, so collapse and the unread-on-re-push behaviour stay visible.
 */
export const buildTick = (tick: number): Notification => {
  const severity = SEVERITIES[tick % SEVERITIES.length];

  if (tick % 3 === 2) {
    const { notification_id: id, namespace, type } = REGISTERED_FIXTURES[0];
    return {
      '@timestamp': new Date().toISOString(),
      notification_id: id,
      namespace,
      type,
      title: `ELSER v2 is deprecated (re-pushed, tick ${tick})`,
      severity,
    };
  }

  return modelStatus({
    entity: `streamed-endpoint-${tick}`,
    state: 'deprecated',
    title: `Streamed notification ${tick}`,
    severity,
    age: 0,
  });
};

/**
 * Reject a fixture that no producer could have written. Registered pairs must satisfy the
 * producer contract; everything must at least survive the read path's parse.
 */
export const validateFixture = (notification: Notification): void => {
  if (isRegisteredNotificationRef(notification.namespace, notification.type)) {
    const parsed = notificationWriteSchema.safeParse(omit(notification, '@timestamp'));
    if (!parsed.success) {
      throw new Error(
        `Fixture "${notification.notification_id}" is invalid: ${parsed.error.message}`
      );
    }
  }

  const readable = notificationReadSchema.safeParse(notification);
  if (!readable.success) {
    throw new Error(
      `Fixture "${notification.notification_id}" would be dropped by the list route: ${readable.error.message}`
    );
  }
};
