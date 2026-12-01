/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RegisterEntityMaintainerConfig } from '@kbn/entity-store/server';
import { getEntitiesAlias, ENTITY_LATEST } from '@kbn/entity-store/common/domain/entity_index';
import { ENTITY_CREATED_BY } from '@kbn/entity-store/common/domain/definitions/common_fields';

export const AI_AGENT_ACCOUNT_MAINTAINER_ID = 'ai_agent_account';
const LOG_PREFIX = `[${AI_AGENT_ACCOUNT_MAINTAINER_ID}]`;
const PAGE_SIZE = 1_000;
const EMAIL_FIELD = 'entity.relationships.acts_on_behalf_of.raw_identifiers.user.email';

interface Account {
  name: string;
  email: string;
  firstSeen?: string;
  installs: number;
}

/**
 * Creates the row of one tool and one account ("Mark's Claude") for every account an install row
 * holds, through the store's create-from-source path. The source document is built here from the
 * install rows: the tool's name and the account email, which derive `ai_agent:{email}@{tool}`, the
 * ID Claude Code telemetry makes. It is not an event. An install that holds two emails (a shared OS
 * account) makes no row.
 */
export const aiAgentAccountMaintainer: RegisterEntityMaintainerConfig = {
  id: AI_AGENT_ACCOUNT_MAINTAINER_ID,
  description:
    'Creates the row of one AI tool and one account from the installs that hold the account email',
  interval: '5m',
  timeout: '10m',
  initialState: {},
  run: async ({ esClient, logger, status, crudClient, signal }) => {
    const { namespace } = status.metadata;
    // Spike guard: a maintainer runs in every space where the store is initialised, and the bake-off
    // must not touch default, nohost or gen-demo. A real change would ship it behind a setting.
    if (!namespace.startsWith('gen-bake-')) {
      return status.state;
    }
    const index = getEntitiesAlias(ENTITY_LATEST, namespace);
    const accounts = new Map<string, Account>();
    let sharedInstalls = 0;
    let searchAfter: Array<string | number> | undefined;
    while (!signal.aborted) {
      const { hits } = await esClient.search<Record<string, unknown>>({
        index,
        size: PAGE_SIZE,
        sort: [{ 'entity.id': 'asc' }],
        ...(searchAfter ? { search_after: searchAfter } : {}),
        query: {
          bool: {
            filter: [
              { term: { 'entity.EngineMetadata.Type': 'ai_agent' } },
              { exists: { field: 'host.id' } },
              { exists: { field: EMAIL_FIELD } },
            ],
          },
        },
        fields: ['entity.id', 'process.ai_agent.name', EMAIL_FIELD, 'entity.lifecycle.first_seen'],
        _source: false,
      });
      for (const hit of hits.hits) {
        const f = (hit.fields ?? {}) as Record<string, unknown[]>;
        const emails = (f[EMAIL_FIELD] ?? []) as string[];
        const name = (f['process.ai_agent.name'] ?? [])[0] as string | undefined;
        if (name && emails.length !== 1) {
          sharedInstalls += 1;
        } else if (name) {
          const email = emails[0].toLowerCase();
          const key = `${email}@${name}`;
          const firstSeen = (f['entity.lifecycle.first_seen'] ?? [])[0] as string | undefined;
          const current = accounts.get(key);
          accounts.set(key, {
            name,
            email,
            installs: (current?.installs ?? 0) + 1,
            firstSeen:
              current?.firstSeen && firstSeen && current.firstSeen < firstSeen
                ? current.firstSeen
                : firstSeen ?? current?.firstSeen,
          });
        }
      }
      if (hits.hits.length < PAGE_SIZE) break;
      searchAfter = hits.hits[hits.hits.length - 1].sort as Array<string | number>;
    }
    if (accounts.size === 0) {
      logger.debug(`${LOG_PREFIX} No installs with an account in namespace ${namespace}`);
      return status.state;
    }

    const requests = [...accounts.values()].map(({ name, email, firstSeen }) => ({
      type: 'ai_agent' as const,
      source: { process: { ai_agent: { name, email } } },
      expectedEntityId: `ai_agent:${email}@${name}`,
      createdBy: ENTITY_CREATED_BY.AiAgentAccountMaintainer,
      ...(firstSeen ? { firstSeen } : {}),
      fields: {
        'entity.namespace': name,
        [EMAIL_FIELD]: email,
        'process.ai_agent.name': name,
      },
    }));
    const result = await crudClient.createEntitiesFromSource(requests);
    logger.info(
      `${LOG_PREFIX} ${accounts.size} accounts: ${result.created.length} created, ${result.alreadyExists.length} already there, ${result.skipped.length} skipped, ${result.failed.length} failed, ${sharedInstalls} installs with more than one account left out`
    );
    if (result.failed.length > 0 || result.skipped.length > 0) {
      logger.warn(
        `${LOG_PREFIX} ${JSON.stringify([...result.skipped, ...result.failed].slice(0, 5))}`
      );
    }
    return status.state;
  },
};
