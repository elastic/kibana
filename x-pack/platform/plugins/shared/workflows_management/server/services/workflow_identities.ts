/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { CoreStart, KibanaRequest } from '@kbn/core/server';
import type { RunAsOwner, WorkflowAccessSubject } from '@kbn/workflows';

type CreationFields = WorkflowAccessSubject & { run_as_owner?: RunAsOwner };

const unavailable = () =>
  Boom.serverUnavailable('Could not determine the workflow creator. Please retry.');

/** Shares a single lookup across access checks, bulk items, nested creates and the response. */
export class WorkflowIdentities {
  private readonly profileIds = new WeakMap<KibanaRequest, Promise<string | null>>();
  private readonly creators = new WeakMap<KibanaRequest, Promise<RunAsOwner | undefined>>();

  constructor(
    private readonly getCore: () => CoreStart,
    public readonly runAsModesEnabled = false
  ) {}

  async getProfileId(request: KibanaRequest): Promise<string | undefined> {
    // Reads can still show public workflows when the caller's identity cannot be determined.
    // Creation awaits the same cached promise directly and must fail in that case.
    if (this.runAsModesEnabled && !request.isFakeRequest) {
      const creator = await this.resolveCreatorIdentity(request).catch(() => undefined);
      return creator?.profile_uid;
    }
    return this.getCurrentProfileId(request);
  }

  private async getCurrentProfileId(request: KibanaRequest): Promise<string | undefined> {
    let profileId = this.profileIds.get(request);
    if (!profileId) {
      profileId = this.getCore().userProfile.getCurrentProfileId({ request });
      this.profileIds.set(request, profileId);
    }
    return (await profileId) ?? undefined;
  }

  async getCreationFields(request: KibanaRequest): Promise<CreationFields> {
    const creator = this.runAsModesEnabled ? await this.resolveCreatorIdentity(request) : undefined;
    const profileId = this.runAsModesEnabled
      ? creator?.profile_uid
      : await this.getProfileId(request);
    if (!profileId) return {};
    return {
      owner_id: profileId,
      access_control: { access_mode: 'public', entries: [] },
      ...(creator && { run_as_owner: creator }),
    };
  }

  resolveCreatorIdentity(request: KibanaRequest): Promise<RunAsOwner | undefined> {
    let creator = this.creators.get(request);
    if (!creator) {
      creator = this.lookupCreator(request).catch(() => {
        throw unavailable();
      });
      this.creators.set(request, creator);
    }
    return creator;
  }

  private async lookupCreator(request: KibanaRequest): Promise<RunAsOwner | undefined> {
    const { authc, authz } = this.getCore().security;
    const principal = authc.getPrincipal(request);
    if (!principal || request.headers['es-security-runas-user']) throw unavailable();
    if (principal.type === 'anonymous' || principal.type === 'service_account') return undefined;
    // Fake requests may carry an initiator, which does not identify their credential.
    if (request.isFakeRequest || !request.auth.isAuthenticated) throw unavailable();
    const user = authc.getCurrentUser(request);
    const realm = user?.authentication_realm?.name;
    if (!user?.username || !realm) throw unavailable();

    let profileId = principal.type === 'user' ? principal.userProfileId : undefined;
    if (!profileId) {
      if (authz.ols) {
        const resolved = await authz.ols.asScoped(request).getPrincipal();
        if (resolved?.type === 'user') profileId = resolved.id;
      } else {
        // Core's public profile lookup reads a session before Basic or API-key credentials.
        // With both present it could name a different user. A null result can also hide an error.
        if (await authc.getRedactedSessionId(request)) throw unavailable();
        profileId = await this.getCurrentProfileId(request);
      }
    }
    if (!profileId) throw unavailable();
    return { profile_uid: profileId, username: user.username, realm };
  }
}
