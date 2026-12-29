/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { CatalogIconStore } from './catalog_icon_store';
import { getErrorMessage } from './get_error_message';
import { CATALOG_START_LOAD_TIMEOUT_MS } from './constants';
import type { CatalogActionTypeRegistry } from './load_catalog_connector_types';
import { loadCatalogConnectorTypes } from './load_catalog_connector_types';
import type { CatalogActionType, ConnectorCatalogStorage, StoredCatalogDefinition } from './types';

export interface ConnectorCatalogHandle {
  /** Resolves when the load is done, failed, timed out, or skipped. Never rejects. */
  ready: Promise<void>;
  /** Aborts a running load and resolves ready without logs. */
  stop: () => void;
}

interface StartConnectorCatalogDeps {
  /** The catalog config. With false, nothing is read or written. */
  isEnabled: boolean;
  storage: Pick<ConnectorCatalogStorage, 'getManifest' | 'getDefinitions' | 'getAssets'>;
  actionTypeRegistry: CatalogActionTypeRegistry;
  iconStore: CatalogIconStore;
  buildType: (definition: StoredCatalogDefinition) => CatalogActionType;
  logger: Logger;
  timeoutMs?: number;
}

export const startConnectorCatalog = ({
  isEnabled,
  storage,
  actionTypeRegistry,
  iconStore,
  buildType,
  logger,
  timeoutMs = CATALOG_START_LOAD_TIMEOUT_MS,
}: StartConnectorCatalogDeps): ConnectorCatalogHandle => {
  if (!isEnabled) {
    return { ready: Promise.resolve(), stop: () => {} };
  }

  const controller = new AbortController();
  const { signal } = controller;

  let timedOut = false;
  const deadline = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const firstLoad = async () => {
    const count = await loadCatalogConnectorTypes({
      storage,
      actionTypeRegistry,
      iconStore,
      buildType,
      logger,
      signal,
    });
    // A result that arrives after an abort registers nothing and logs nothing.
    if (!signal.aborted) {
      logger.info(`Registered ${count} connector type(s) from the connector catalog.`);
    }
  };

  // Ends the wait at once on abort, even if a read hangs.
  const aborted = new Promise<void>((resolve) => {
    signal.addEventListener('abort', () => resolve(), { once: true });
  });

  const run = async (): Promise<void> => {
    try {
      await Promise.race([firstLoad(), aborted]);
    } catch (error) {
      if (!signal.aborted) {
        logger.warn(`The first connector catalog load failed: ${getErrorMessage(error)}`);
      }
    } finally {
      clearTimeout(deadline);
    }
    if (timedOut) {
      logger.warn(
        `The first connector catalog load timed out after ${timeoutMs} ms. Catalog connector types or their icons may be unavailable.`
      );
    }
  };
  const ready = run();

  return {
    ready,
    stop: () => {
      controller.abort();
    },
  };
};
