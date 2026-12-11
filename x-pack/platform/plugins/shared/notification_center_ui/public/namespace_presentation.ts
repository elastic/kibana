/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IconType } from '@elastic/eui';
import { NOTIFICATION_REGISTRY } from '@kbn/notification-center-plugin/common';
import type {
  NotificationNamespace,
  NotificationNamespaceIcon,
} from '@kbn/notification-center-plugin/common';

const FALLBACK_NAMESPACE_ICON: NotificationNamespaceIcon = 'bell';

export interface NamespacePresentation {
  prettyName: string;
  icon: IconType;
}

const isNotificationNamespace = (value: string): value is NotificationNamespace =>
  Object.hasOwn(NOTIFICATION_REGISTRY, value);

/** Icon and label for a producing application, including namespaces the registry no longer lists. */
export const getNamespacePresentation = (namespace: string): NamespacePresentation => {
  if (!isNotificationNamespace(namespace)) {
    return { prettyName: namespace, icon: FALLBACK_NAMESPACE_ICON };
  }

  const definition = NOTIFICATION_REGISTRY[namespace];
  return { prettyName: definition.pretty_name, icon: definition.icon };
};
