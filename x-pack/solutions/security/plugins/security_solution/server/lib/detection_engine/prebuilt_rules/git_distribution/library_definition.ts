/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export interface LibraryDefinition {
  id: string;
  transport: StaticTransport | GitTransport;
  trust: SshSignatureTrust;
  /**
   * Hosts a repository URL found in the unsigned `head` file of a static feed may point to. The
   * hint is ignored when its host is not listed.
   */
  allowedRepoHosts?: string[];
  /** Libraries are read only for now. Rule Libraries may add writable ones. */
  write: 'none';
}

export interface StaticTransport {
  type: 'static';
  /** Base URL of the feed, without the channel. */
  url: string;
  channel: string;
}

/** A git server speaking smart HTTP (`git-upload-pack`, protocol v2). */
export interface GitTransport {
  type: 'git';
  /** Repository URL, e.g. `https://github.com/org/repo.git`. */
  url: string;
  /** Publications are the tags `refs/tags/<channel>/<seq>`. */
  channel: string;
  objectFormat: 'sha1' | 'sha256';
}

export interface SshSignatureTrust {
  type: 'sshsig';
  /** `authorized_keys` formatted public keys. */
  publicKeys: string[];
}

export const ELASTIC_LIBRARY_ID = 'elastic';

/** Builds the definition of the one library there is for now from config. */
export function createElasticLibraryDefinition(
  feed:
    | {
        url: string;
        channel: string;
        publicKeys: string[];
        transport?: 'static' | 'git';
        objectFormat?: 'sha1' | 'sha256';
        allowedRepoHosts?: string[];
      }
    | undefined
): LibraryDefinition {
  if (!feed) {
    throw new Error(
      'xpack.securitySolution.prebuiltRulesGitFeed must be configured when prebuiltRulesGitDistributionEnabled is on'
    );
  }

  return {
    id: ELASTIC_LIBRARY_ID,
    transport:
      feed.transport === 'git'
        ? {
            type: 'git',
            url: feed.url,
            channel: feed.channel,
            objectFormat: feed.objectFormat ?? 'sha1',
          }
        : { type: 'static', url: feed.url, channel: feed.channel },
    trust: { type: 'sshsig', publicKeys: feed.publicKeys },
    allowedRepoHosts: feed.allowedRepoHosts,
    write: 'none',
  };
}
