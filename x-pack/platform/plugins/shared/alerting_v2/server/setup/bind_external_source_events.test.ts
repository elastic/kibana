/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Container } from 'inversify';
import { actionsMock } from '@kbn/actions-plugin/server/mocks';
import { EXTERNAL_SOURCE_TYPES } from '@kbn/alerting-v2-schemas';
import { KibanaContainerModule, OnSetup, PluginSetup } from '@kbn/core-di';
import { CoreSetup } from '@kbn/core-di-server';
import { coreMock } from '@kbn/core/server/mocks';
import { EXTERNAL_SOURCE_EVENT_REGISTRY } from '../lib/external_sources/external_source_event_registry';
import type { AlertingServerSetupDependencies } from '../types';
import { bindExternalSourceEvents } from './bind_external_source_events';

describe('bindExternalSourceEvents', () => {
  const setup = ({ inboundEventsEnabled }: { inboundEventsEnabled: boolean }) => {
    const { pubsub } = coreMock.createSetup();
    const actions = actionsMock.createSetup();
    const actionsConfig = actions.getActionsConfigurationUtilities();
    jest.mocked(actionsConfig.isInboundEventsEnabled).mockReturnValue(inboundEventsEnabled);

    const container = new Container();
    container.bind(CoreSetup('pubsub')).toConstantValue(pubsub);
    container
      .bind(PluginSetup<AlertingServerSetupDependencies['actions']>('actions'))
      .toConstantValue(actions);
    container.load(new KibanaContainerModule((options) => bindExternalSourceEvents(options)));

    container.getAll(OnSetup, { chained: true }).forEach((onSetup) => onSetup(container));

    return { pubsub };
  };

  it('subscribes to the topics of every external source type when inbound events are on', () => {
    const { pubsub } = setup({ inboundEventsEnabled: true });

    const expected = EXTERNAL_SOURCE_TYPES.flatMap((type) =>
      EXTERNAL_SOURCE_EVENT_REGISTRY[type].topics.map((topic) => [
        topic,
        { consumer: `external_source_${type}`, handler: expect.any(Function) },
      ])
    );
    expect(expected.length).toBeGreaterThan(0);
    expect(pubsub.subscribe.mock.calls).toEqual(expected);
  });

  it('subscribes to nothing when inbound events are off', () => {
    const { pubsub } = setup({ inboundEventsEnabled: false });

    expect(pubsub.subscribe).not.toHaveBeenCalled();
  });
});
