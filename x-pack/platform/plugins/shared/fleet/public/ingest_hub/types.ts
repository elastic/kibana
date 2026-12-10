/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ComponentType } from 'react';
import type { CoreStart } from '@kbn/core/public';
import type { Observable } from 'rxjs';
import type { IconType } from '@elastic/eui';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/public';
import type { CloudStart } from '@kbn/cloud-plugin/public';
import type { FleetStart } from '../plugin';

export interface IngestFlow {
  id: string;
  title: string;
  description: string;
  icon: IconType;
  category: string;
  order?: number;
  component: ComponentType;
}

export interface IngestHubStartDependencies {
  spaces?: SpacesPluginStart;
  cloud?: CloudStart;
  fleet: FleetStart;
}

/** Ingest Hub's start services, built from Fleet's own start services and start contract. */
export type IngestHubStartServices = [CoreStart, IngestHubStartDependencies];

/** The dependencies `navigationAvailable$` needs. */
export type IngestHubNavigationDeps = Pick<IngestHubStartDependencies, 'spaces' | 'cloud'>;

export interface IngestHubStart {
  registerIngestFlow: (flow: IngestFlow) => void;
  navigationAvailable$: Observable<boolean>;
}
