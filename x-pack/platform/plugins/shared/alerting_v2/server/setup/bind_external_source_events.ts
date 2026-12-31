/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EXTERNAL_SOURCE_TYPES, type ExternalSourceType } from '@kbn/alerting-v2-schemas';
import type { ConnectorEventHubFields } from '@kbn/connector-topics';
import type { PubSubEvent } from '@kbn/core/server';
import { createToken, PluginSetup, type KibanaContainerModuleLoadOptions } from '@kbn/core-di';
import { CoreSetup } from '@kbn/core-di-server';
import type { AlertingServerSetupDependencies } from '../types';
import {
  EXTERNAL_SOURCE_EVENT_REGISTRY,
  type ExternalSourceEventTopic,
} from '../lib/external_sources/external_source_event_registry';
import { ExternalSourceEventSubscriber } from '../lib/external_sources/external_source_event_subscriber';

/** One bus topic that carries events of one external source type. */
interface ExternalSourceEventSubscription {
  readonly type: ExternalSourceType;
  readonly topic: ExternalSourceEventTopic;
}

const ExternalSourceEventSubscriptionToken = createToken<ExternalSourceEventSubscription>(
  'alerting_v2.ExternalSourceEventSubscription'
);

/**
 * Subscribes to the connector event topics of every supported external source type, so the events
 * are written as alerts or signals by `ExternalSourceEventSubscriber`.
 *
 * Subscribing is only possible during setup, and Actions registers the topics itself, which this
 * order does not depend on. Core starts delivering before this plugin starts, so the handler is
 * wrapped with `inject`: it waits for the plugin start before it resolves the subscriber, and an
 * event that arrives early is handled once the plugin is up.
 *
 * Actions only registers and publishes the topics when `xpack.actions.inboundEvents.enabled` is on.
 * That setting is read at startup, so with it off nothing is subscribed, which also keeps core from
 * warning about a subscription to a topic no plugin registered.
 */
export function bindExternalSourceEvents({ bind, onSetup }: KibanaContainerModuleLoadOptions) {
  bind(ExternalSourceEventSubscriber).toSelf().inSingletonScope();

  EXTERNAL_SOURCE_TYPES.forEach((type) => {
    EXTERNAL_SOURCE_EVENT_REGISTRY[type].topics.forEach((topic) => {
      bind(ExternalSourceEventSubscriptionToken).toConstantValue({ type, topic });
    });
  });

  onSetup(
    ExternalSourceEventSubscriptionToken,
    CoreSetup('pubsub'),
    PluginSetup<AlertingServerSetupDependencies['actions']>('actions'),
    ({ inject }, { type, topic }, pubsub, actions) => {
      if (!actions.getActionsConfigurationUtilities().isInboundEventsEnabled()) {
        return;
      }
      pubsub.subscribe(topic, {
        consumer: `external_source_${type}`,
        handler: inject(
          ExternalSourceEventSubscriber,
          (subscriber, event: PubSubEvent<ConnectorEventHubFields>) =>
            subscriber.handle({ type, event: event.data })
        ),
      });
    }
  );
}
