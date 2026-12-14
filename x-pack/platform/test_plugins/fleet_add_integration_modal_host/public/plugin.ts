/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AppMountParameters, CoreSetup, Plugin } from '@kbn/core/public';
import type { FleetStart } from '@kbn/fleet-plugin/public';

export interface FleetAddIntegrationModalHostStartDeps {
  fleet: FleetStart;
}

/** Test-only host for Fleet's Add integration modal, used by its Scout suite. */
export class FleetAddIntegrationModalHostPlugin implements Plugin<
  void,
  void,
  object,
  FleetAddIntegrationModalHostStartDeps
> {
  public setup(core: CoreSetup<FleetAddIntegrationModalHostStartDeps>) {
    core.application.register({
      id: 'fleetAddIntegrationModalHost',
      title: 'Add integration modal host',
      visibleIn: [],
      async mount(params: AppMountParameters) {
        const [coreStart, { fleet }] = await core.getStartServices();
        const { renderApp } = await import('./application');
        return renderApp(coreStart, fleet, params);
      },
    });
  }

  public start() {}
  public stop() {}
}
