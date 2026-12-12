/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorDrift } from '../../drift_types';
import { newerVersionMarkerOf } from '../issue_marker';

/** A source whose vendor names a higher version than its URL does. */
export interface NewerVersionSource {
  readonly source: string;
  /** The source's URL, at the current version. */
  readonly url?: string;
  /** The newer version's URL, once the check worked it out. */
  readonly newerUrl?: string;
  readonly current: string;
  readonly latest: string;
  /** Set when the connector sends the version itself. */
  readonly sentByConnector?: true;
}

/** The sources of a drift whose vendor names a newer version. */
export const newerVersionsOf = ({ sources, newer }: ConnectorDrift): NewerVersionSource[] =>
  Object.entries(sources).flatMap(([source, { url, newerVersion }]) => {
    const moved = newer?.sources[source];
    return newerVersion
      ? [
          {
            source,
            ...(url ? { url } : {}),
            ...(moved?.url ? { newerUrl: moved.url } : {}),
            ...(moved?.sentByConnector ? { sentByConnector: true as const } : {}),
            ...newerVersion,
          },
        ]
      : [];
  });

/** The hidden markers of the sources an issue reports a newer version of. */
export const newerVersionMarkers = (drift: ConnectorDrift): string[] =>
  newerVersionsOf(drift).map(({ source }) => newerVersionMarkerOf(source));

/** The command that moves a source to the vendor's newer version. */
export const moveCommand = (connector: string, source: string, url?: string): string =>
  `node scripts/connector_vendor_api --connector ${connector.replace(/^\./, '')} --source ${source}=${
    url ?? '<URL of the newer version>'
  }`;
