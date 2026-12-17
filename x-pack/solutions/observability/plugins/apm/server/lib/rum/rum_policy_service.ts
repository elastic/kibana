/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { omit } from 'lodash';
import type { Logger, SavedObjectsClientContract, SavedObjectsType } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { schema, urlString } from '@kbn/config-schema';
import type { AgentlessRumClient, AgentlessRumPolicy } from '@kbn/fleet-plugin/server';

export const RUM_POLICY_TYPE = 'apm-rum-policy';
const RUM_POLICY_ID = 'default';
const MAX_TOKENS = 10;
const MAX_ORIGINS = 100;
const MAX_PUBLISH_ATTEMPTS = 3;

export const rumSettingsSchema = schema.object({
  enabled: schema.boolean(),
  allowed_origins: schema.arrayOf(urlString(), { maxSize: MAX_ORIGINS }),
});

// Forward compatibility ignores unknown fields at every level, so a rollback can read newer policies.
const createRumPolicySchemaV1 = (unknowns: 'forbid' | 'ignore') =>
  schema.object(
    {
      revision: schema.number({ min: 1, max: Number.MAX_SAFE_INTEGER }),
      deleted: schema.boolean(),
      ...rumSettingsSchema.getPropSchemas(),
      client_tokens: schema.arrayOf(
        schema.object(
          {
            id: schema.string({ maxLength: 128 }),
            sha256: schema.string({ maxLength: 64 }),
            created_at: schema.string({ maxLength: 64 }),
          },
          { unknowns }
        ),
        { maxSize: MAX_TOKENS }
      ),
    },
    { unknowns }
  );

const createRumPolicySchemaV2 = (unknowns: 'forbid' | 'ignore') =>
  schema.object(
    {
      ...createRumPolicySchemaV1(unknowns).getPropSchemas(),
      automatic_repair_revision: schema.maybe(
        schema.number({ min: 1, max: Number.MAX_SAFE_INTEGER })
      ),
    },
    { unknowns }
  );

export const rumPolicySavedObject: SavedObjectsType = {
  name: RUM_POLICY_TYPE,
  namespaceType: 'agnostic',
  hidden: true,
  mappings: { dynamic: false, properties: {} },
  modelVersions: {
    1: {
      changes: [],
      schemas: {
        forwardCompatibility: createRumPolicySchemaV1('ignore'),
        create: createRumPolicySchemaV1('forbid'),
      },
    },
    2: {
      changes: [],
      schemas: {
        forwardCompatibility: createRumPolicySchemaV2('ignore'),
        create: createRumPolicySchemaV2('forbid'),
      },
    },
  },
};

type RumSettings = Pick<AgentlessRumPolicy, 'enabled' | 'allowed_origins'>;
type SavedRumPolicy = AgentlessRumPolicy & {
  automatic_repair_revision?: number;
};

const emptyPolicy: SavedRumPolicy = {
  revision: 0,
  deleted: true,
  enabled: false,
  allowed_origins: [],
  client_tokens: [],
};

export class RumPolicyService {
  constructor(
    private readonly savedObjects: SavedObjectsClientContract,
    private readonly agentless: AgentlessRumClient,
    private readonly logger: Logger
  ) {}

  public isConfigured(): boolean {
    return this.agentless.isConfigured();
  }

  private async read() {
    try {
      return await this.savedObjects.get<SavedRumPolicy>(RUM_POLICY_TYPE, RUM_POLICY_ID);
    } catch (error) {
      if (!SavedObjectsErrorHelpers.isNotFoundError(error)) {
        throw error;
      }
    }
  }

  public async getSettings() {
    const {
      enabled,
      allowed_origins: allowedOrigins,
      client_tokens: tokens,
    } = (await this.read())?.attributes ?? emptyPolicy;

    return {
      enabled,
      allowed_origins: allowedOrigins,
      client_tokens: tokens.map(({ id, created_at: createdAt }) => ({
        id,
        created_at: createdAt,
      })),
    };
  }

  public async updateSettings(settings: RumSettings): Promise<boolean> {
    // Agentless API owns the policy rules. Ask it before saving so Kibana never stores a policy
    // that publishing would reject. Revoking tokens and deleting the policy skip this check, so
    // they still work when Agentless API is down.
    const saved = this.read();
    const current = (await saved)?.attributes ?? emptyPolicy;
    // Agentless API ignores the revision of a validation request, but its schema requires one.
    const valid = await this.agentless
      .validate({
        ...omit(current, 'automatic_repair_revision'),
        ...settings,
        deleted: false,
        revision: Math.max(current.revision, 1),
      })
      .catch(() => {
        throw Boom.badGateway('Could not validate the RUM policy');
      });
    if (!valid) {
      throw Boom.badRequest('Allowed origins must be unique HTTP(S) origins or a literal wildcard');
    }
    const origins = new Set(settings.allowed_origins);
    await this.save((policy) => {
      if (
        !policy.deleted &&
        policy.enabled === settings.enabled &&
        policy.allowed_origins.length === origins.size &&
        policy.allowed_origins.every((origin) => origins.has(origin))
      ) {
        return policy;
      }
      return { ...policy, ...settings, deleted: false };
    }, saved);
    return this.publishLatest();
  }

  public async createToken() {
    const saved = this.read();
    if (((await saved)?.attributes.client_tokens.length ?? 0) >= MAX_TOKENS) {
      throw Boom.conflict('RUM policies allow up to 10 client tokens');
    }
    const { token, ...record } = await this.agentless.mintToken().catch(() => {
      throw Boom.badGateway('Could not mint a RUM token');
    });
    await this.save((policy) => {
      if (policy.client_tokens.length >= MAX_TOKENS) {
        throw Boom.conflict('RUM policies allow up to 10 client tokens');
      }
      return {
        ...policy,
        deleted: false,
        client_tokens: [...policy.client_tokens, record],
      };
    }, saved);
    return {
      id: record.id,
      created_at: record.created_at,
      token,
      published: await this.publishLatest(),
    };
  }

  public async revokeToken(id: string): Promise<boolean> {
    await this.save((policy) => {
      const tokens = policy.client_tokens.filter((token) => token.id !== id);
      return tokens.length === policy.client_tokens.length
        ? policy
        : { ...policy, client_tokens: tokens };
    });
    return this.publishLatest();
  }

  public async deleteSettings(): Promise<boolean> {
    await this.save((policy) => (policy.deleted ? policy : { ...emptyPolicy }));
    return this.publishLatest();
  }

  /**
   * Publishes the latest saved revision. Kibana cannot make the save and the Agentless write
   * atomic across instances, so it re-reads after publishing and republishes if a newer
   * revision was saved meanwhile. The recovery task covers any remaining gap; rejecting
   * revisions older than one already applied is the Agentless API's responsibility.
   */
  public async publishLatest(signal?: AbortSignal): Promise<boolean> {
    try {
      signal?.throwIfAborted();
      let saved = await this.read();
      if (!saved) {
        return true;
      }
      for (let attempt = 0; attempt < MAX_PUBLISH_ATTEMPTS; attempt++) {
        signal?.throwIfAborted();
        const sentRevision = saved.attributes.revision;
        const currentRevision = await this.agentless.publish(
          omit(saved.attributes, 'automatic_repair_revision'),
          { signal }
        );
        signal?.throwIfAborted();
        const latest = await this.read();
        signal?.throwIfAborted();
        if (currentRevision !== undefined) {
          if (currentRevision < sentRevision) {
            throw new Error(
              `Unexpected RUM revision conflict with older revision ${currentRevision}`
            );
          }
          const repaired = await this.save(
            (policy) => {
              signal?.throwIfAborted();
              // Recheck on each Saved Object version conflict before bumping the revision.
              if (
                policy === emptyPolicy ||
                (policy.revision > sentRevision && policy.revision >= currentRevision)
              ) {
                return policy;
              }
              if (
                policy.revision === sentRevision &&
                sentRevision === currentRevision &&
                policy.automatic_repair_revision === sentRevision
              ) {
                throw Boom.conflict(
                  `RUM policy revision ${sentRevision} still conflicts after automatic repair`
                );
              }
              return {
                ...policy,
                automatic_repair_revision: currentRevision + 1,
              };
            },
            Promise.resolve(latest),
            currentRevision
          );
          if (repaired) {
            this.logger.warn(
              `Automatically repaired RUM policy revision ${sentRevision} by moving past stored revision ${currentRevision}`
            );
          }
          saved = await this.read();
          if (!saved) {
            return false;
          }
          continue;
        }
        if (!latest || latest.attributes.revision <= sentRevision) {
          return true;
        }
        saved = latest;
      }
      this.logger.warn('The RUM policy kept changing while it was being published.');
      return false;
    } catch (error) {
      if (!signal?.aborted) {
        this.logger.warn(
          `Could not publish the saved RUM policy. Task Manager will retry: ${error.message}`
        );
      }
      return false;
    }
  }

  private async save(
    change: (policy: SavedRumPolicy) => SavedRumPolicy,
    initial = this.read(),
    minRevision = 0
  ): Promise<boolean> {
    let saved = await initial;
    for (let attempt = 0; attempt < 5; attempt++) {
      const policy = saved?.attributes ?? emptyPolicy;
      const next = change(policy);
      if (next === policy) {
        return false;
      }
      if (Math.max(policy.revision, minRevision) >= Number.MAX_SAFE_INTEGER) {
        throw Boom.conflict('RUM policy revision limit reached');
      }
      next.revision = Math.max(policy.revision, minRevision) + 1;
      try {
        if (saved) {
          if (!saved.version) {
            throw new Error('Saved RUM policy has no Saved Object version');
          }
          await this.savedObjects.update(RUM_POLICY_TYPE, RUM_POLICY_ID, next, {
            version: saved.version,
          });
        } else {
          await this.savedObjects.create(RUM_POLICY_TYPE, next, {
            id: RUM_POLICY_ID,
          });
        }
        return true;
      } catch (error) {
        if (!SavedObjectsErrorHelpers.isConflictError(error)) {
          throw error;
        }
      }
      if (attempt < 4) {
        saved = await this.read();
      }
    }
    throw Boom.conflict('The RUM policy changed while it was being saved');
  }
}
