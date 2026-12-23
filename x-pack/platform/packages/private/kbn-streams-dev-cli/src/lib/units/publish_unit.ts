/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ToolingLog } from '@kbn/tooling-log';
import { createFailError } from '@kbn/dev-cli-errors';
import type { StreamsUnit } from '@kbn/streams-schema';
import { KibanaRequestError } from '../clients/kibana_request_error';
import type { KibanaDevClient } from '../clients/kibana_client';
import { resolveCredentials } from './credentials';

export interface PublishUnitDeps {
  kibana: KibanaDevClient;
  log: ToolingLog;
}

/** What each failure of the publish request usually means on a local deployment. */
const PUBLISH_HINTS: Readonly<Record<number, string>> = {
  404: 'The unit APIs are off. Add the settings `status` lists to config/kibana.dev.yml and restart Kibana.',
  502: "The distributor rejected Kibana's client certificate. Check the xpack.streams.distributor.ssl.* settings.",
  503: 'Kibana could not reach the distributor, or has no encryption key. Run `status`.',
};

/**
 * Has Kibana run the checks of a save on a unit, with the distributor's validation, and nothing
 * else: no key is minted and nothing is stored or published. The body is the one `publishUnit`
 * sends, so the distributor sees the same validation request.
 */
export const validateUnitThroughKibana = (
  unit: StreamsUnit.Configuration,
  { kibana }: Pick<PublishUnitDeps, 'kibana'>
): Promise<StreamsUnit.ValidateResponse> => {
  const secrets = resolveCredentials(unit);
  return kibana.validateUnit({
    unit,
    ui_metadata: {},
    ...(Object.keys(secrets).length > 0 ? { secrets } : {}),
  });
};

/**
 * Publishes a unit through Kibana: the same `PUT` the map's Save button sends. Kibana seals
 * the credentials, has the distributor validate and compile the unit, stores it, and hands
 * it to the distributor, which writes the StreamUnit the controller deploys.
 */
export const publishUnit = async (
  unit: StreamsUnit.Configuration,
  { kibana, log }: PublishUnitDeps
): Promise<void> => {
  const secrets = resolveCredentials(unit);
  log.debug(`Credentials sent with the unit: ${Object.keys(secrets).join(', ') || '(none)'}`);

  try {
    const response = await kibana.putUnit({
      unit,
      // An empty layout lets the map lay the nodes out itself.
      ui_metadata: {},
      ...(Object.keys(secrets).length > 0 ? { secrets } : {}),
    });
    if (response.api_keys_may_remain) {
      log.warning('Kibana could not confirm it revoked the keys of removed components.');
    }
  } catch (error) {
    if (error instanceof KibanaRequestError) {
      const hint = PUBLISH_HINTS[error.status];
      throw createFailError(`Publishing failed. ${error.message}${hint ? `\n${hint}` : ''}`);
    }
    throw error;
  }
};
