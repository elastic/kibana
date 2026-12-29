/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import googleApis from '../auth_types/endpoints/google_apis.json';
import googleOauth from '../auth_types/endpoints/google_oauth.json';
import microsoftGraph from '../auth_types/endpoints/microsoft_graph.json';
import microsoftLogin from '../auth_types/endpoints/microsoft_login.json';
import microsoftSovereign from '../auth_types/endpoints/microsoft_sovereign.json';

/**
 * Server sets several connectors and auth types share, named in the `include` of an
 * `endpoints.json`. The data only: it is checked by the tests of this folder, and no schema is
 * loaded to read it, so auth types can take their URLs from here.
 */
export interface SharedSet {
  readonly variables?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly servers: ReadonlyArray<{
    readonly id: string;
    readonly url: string;
    readonly purpose: string;
  }>;
  /** Where the vendor publishes these hosts; connectors that include the set inherit it. */
  readonly source?: {
    readonly url: string;
    readonly extractor: string;
    readonly accepted?: {
      readonly extra?: readonly string[];
      readonly missing?: readonly string[];
      readonly reason: string;
    };
  };
}

export const SHARED_SETS: Readonly<Record<string, SharedSet>> = {
  google_apis: googleApis,
  google_oauth: googleOauth,
  microsoft_graph: microsoftGraph,
  microsoft_login: microsoftLogin,
  microsoft_sovereign: microsoftSovereign,
};

/** The URL template of a server of a shared set, such as `google_oauth` and `token`. */
export const sharedServerUrl = (set: string, server: string): string => {
  const url = SHARED_SETS[set]?.servers.find(({ id }) => id === server)?.url;
  if (!url) throw new Error(`No server "${server}" in the shared set "${set}".`);
  return url;
};
