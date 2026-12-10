/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client as EsClient } from '@elastic/elasticsearch';
import type { SavedObjectReference } from '@kbn/core-saved-objects-server';
import { ALERTING_CASES_SAVED_OBJECT_INDEX } from '@kbn/core-saved-objects-server';
import type { ScoutLogger, ScoutTestConfig } from '@kbn/scout';
import { measurePerformanceAsync } from '@kbn/scout';
import { EXTERNAL_SOURCE_SAVED_OBJECT_TYPE } from '../../../../common/saved_object_types';
import type { ExternalSourceSavedObjectAttributes } from '../../../../server/saved_objects';
import { EXTERNAL_SOURCE_CONNECTOR_REFERENCE_NAME } from '../../../../server/saved_objects/external_source_references';
import { createSystemIndicesEsClient } from './system_indices_es_client';

/** Restricted indices also need the Kibana product-origin header. */
const SAVED_OBJECT_ES_HEADERS = {
  'x-elastic-product-origin': 'kibana',
};

const DEFAULT_SPACE_ID = 'default';

/** The versions Kibana stamps on an external source it writes at model version 1. */
const CORE_MIGRATION_VERSION = '8.8.0';
const TYPE_MIGRATION_VERSION = '10.1.0';

/**
 * `namespaceType: 'multiple-isolated'` is a multi-namespace type: the raw document id never carries
 * the space, which is stored in `namespaces` instead. An id is therefore unique across all spaces.
 */
const getDocumentId = (id: string): string => `${EXTERNAL_SOURCE_SAVED_OBJECT_TYPE}:${id}`;

export interface SeedExternalSourceParams {
  /** Unique across every space, as for any multi-namespace saved object type. */
  id: string;
  attributes: ExternalSourceSavedObjectAttributes;
  /** Defaults to one `connector` reference to `attributes.connector_id`. */
  references?: SavedObjectReference[];
  spaceId?: string;
}

/**
 * Test-time direct-index access to the external source saved object. The type is hidden and not
 * importable, so until the external source write API exists, specs seed it as raw documents.
 */
export interface ExternalSourceSavedObjectService {
  /** Writes an external source the way the saved objects repository stores it. */
  create: (params: SeedExternalSourceParams) => Promise<void>;
  /** Deletes every external source in every space. */
  cleanUp: () => Promise<void>;
}

export const getExternalSourceSavedObjectService = ({
  log,
  esClient,
  config,
}: {
  log: ScoutLogger;
  esClient: EsClient;
  config: ScoutTestConfig;
}): ExternalSourceSavedObjectService => {
  let savedObjectClientPromise: Promise<EsClient> | undefined;

  /**
   * Lazy: provision `system_indices_superuser` once, then return a child client that always sends
   * the product-origin header. `.kibana_alerting_cases` is a restricted index.
   */
  const getSavedObjectClient = (): Promise<EsClient> => {
    if (!savedObjectClientPromise) {
      savedObjectClientPromise = createSystemIndicesEsClient(esClient, config).then((client) =>
        client.child({ headers: SAVED_OBJECT_ES_HEADERS })
      );
    }
    return savedObjectClientPromise;
  };

  return {
    create: ({ id, attributes, references, spaceId = DEFAULT_SPACE_ID }) =>
      measurePerformanceAsync(log, 'externalSourceSavedObject.create', async () => {
        const client = await getSavedObjectClient();
        await client.create({
          index: ALERTING_CASES_SAVED_OBJECT_INDEX,
          id: getDocumentId(id),
          document: {
            type: EXTERNAL_SOURCE_SAVED_OBJECT_TYPE,
            namespaces: [spaceId],
            [EXTERNAL_SOURCE_SAVED_OBJECT_TYPE]: attributes,
            references: references ?? [
              {
                name: EXTERNAL_SOURCE_CONNECTOR_REFERENCE_NAME,
                type: 'action',
                id: attributes.connector_id,
              },
            ],
            managed: false,
            coreMigrationVersion: CORE_MIGRATION_VERSION,
            typeMigrationVersion: TYPE_MIGRATION_VERSION,
            created_at: attributes.createdAt,
            updated_at: attributes.updatedAt,
          },
          refresh: 'wait_for',
        });
      }),

    cleanUp: () =>
      measurePerformanceAsync(log, 'externalSourceSavedObject.cleanUp', async () => {
        const client = await getSavedObjectClient();
        await client.deleteByQuery({
          index: ALERTING_CASES_SAVED_OBJECT_INDEX,
          query: { term: { type: EXTERNAL_SOURCE_SAVED_OBJECT_TYPE } },
          conflicts: 'proceed',
          refresh: true,
        });
      }),
  };
};
