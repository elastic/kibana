/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Privilege, PrivilegeSet } from '@kbn/core-http-server';

/** EUI icon type shown beside the namespace in the Notification Center. */
export const NOTIFICATION_NAMESPACE_ICONS = [
  'machineLearningApp',
  'productAgent',
  'workflow',
  'alert',
  'casesApp',
  'reportingApp',
  'cloud',
  'bell',
] as const;

export type NotificationNamespaceIcon = (typeof NOTIFICATION_NAMESPACE_ICONS)[number];

/** Display metadata for one notification type within a namespace. */
export interface NotificationDisplayMetadata {
  /** Human-readable label shown in UI filters and notification detail. */
  display_name: string;
  /** Short explanation of what the entry represents. */
  description: string;
}

/**
 * The nature of a notification type. `state` (default) represents the current state of an
 * entity and these types of notifications get de-duped at query time. `timeseries` is a stream of
 * discrete, timestamped occurrences. Each occurrence creating a new notification for users.
 */
export type NotificationKind = 'state' | 'timeseries';

/** UI-facing definition of one notification type within a namespace. */
export interface NotificationTypeDefinition extends NotificationDisplayMetadata {
  /**
   * Static LaunchDarkly key gating this type. Use this convention:
   * `notificationCenter.types.<namespace>.<typeId>`.
   * Kept as a literal so the feature flag code-ref scanner can discover it.
   * Omit to send this notification type immediately with no gate.
   */
  feature_flag?: string;
  /** Notification nature; defaults to `state` when omitted. */
  kind?: NotificationKind;
  /**
   * `api:` privilege (or privilege set) from the adopter's own registered Kibana feature that a
   * user needs to see this type. Without it the type follows the default audience rules.
   * With it, notifications of this type that name no user are visible to everyone holding the
   * privilege, and addressed ones are hidden from users who lack it. Evaluated per request in the
   * current space, so role changes apply immediately. Privilege names only, never role names.
   */
  visible_with_privilege?: Privilege | PrivilegeSet;
}

/**
 * An application that is allowed to produce notifications.
 * Namespaces are product areas (inference, agents, workflows, alerts), not Kibana space ids.
 */
export interface NotificationNamespaceDefinition {
  /** User-facing name of the producing application. */
  pretty_name: string;
  /** EUI icon type for the producing application. */
  icon: NotificationNamespaceIcon;
  types: Readonly<Record<string, NotificationTypeDefinition>>;
}
