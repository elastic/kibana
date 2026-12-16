/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IconType } from '@elastic/eui';

/** Profile avatar of the sender: an uploaded image when present, otherwise initials and color. */
export interface NotificationSenderAvatar {
  imageUrl?: string;
  initials?: string;
  color?: string;
}

export type NotificationSeverity = 'info' | 'warning' | 'error' | 'critical';

/** One row in the notification list. The plugin maps API documents onto this shape. */
export interface NotificationViewItem {
  id: string;
  /** Plain text, used for accessible labels. */
  title: string;
  /** Title split into bold and plain runs; falls back to `title` when absent. */
  titleSegments?: Array<{ text: string; style?: string }>;
  timestamp: string;
  severity: NotificationSeverity;
  isRead: boolean;
  namespaceLabel: string;
  namespaceIcon: IconType;
  senderLabel?: string;
  /** Resolved profile avatar of the sender. Absent for component senders. */
  senderAvatar?: NotificationSenderAvatar;
  /** Label of the call-to-action, when the row can navigate. */
  ctaLabel?: string;
  /** Resolved URL for modified clicks and open-in-new-tab. */
  href?: string;
}
