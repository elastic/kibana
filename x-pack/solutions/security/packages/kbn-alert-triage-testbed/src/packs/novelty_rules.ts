/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { sha256 } from '../canonical';
import type { Fields, PackScenario, RulePin, SourceBuilder } from '../pack';
import type { Kind } from '../schema';
import { actor, CHROME } from './cloud_pack';
import type { ProfileName } from './cloud_pack';
import { thinScenariosOf } from './thin_pack';
import type { ThinProfile, ThinSpec } from './thin_pack';

export const MANAGED_FIELD = 'network_enrichment.source_ip.managed';

const PYTHON = 'python-requests/2.31.0';
const GIT = 'git/2.43.0';
const GCLOUD = 'google-cloud-sdk gcloud/460.0.0';
const DOCKER = 'docker/24.0.7 go/go1.20.10 os/linux arch/amd64';

const HOURS: Record<ProfileName, number> = {
  attack: 3,
  stealth: 22,
  lookalike: 13,
  routine_admin: 10,
  benign_but_alarming: 6,
};

const PROFILE_ORDER: ProfileName[] = [
  'attack',
  'stealth',
  'lookalike',
  'routine_admin',
  'benign_but_alarming',
];

interface Story {
  fields: Fields;
  history: Fields;
}

type Stories = Record<ProfileName, Story[]>;

export interface NoveltyRule {
  slug: string;
  ruleNumber: number;
  kind: Kind;
  builder: SourceBuilder;
  name: string;
  description: string;
  query: string;
  index: string;
  newTermsFields: string[];
  attributeBy: string;
  base: Fields;
  stories: Stories;
  matches: (fields: Fields) => boolean;
}

const uuidOf = (slug: string): string => {
  const hex = sha256(`alert-triage-testbed:novelty:${slug}`).slice(0, 32);
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)]
    .join('-')
    .toLowerCase();
};

type Range = 'unmanaged' | 'managed' | 'prior';

const ADDRESS_PREFIX: Record<Range, string> = {
  unmanaged: '198.18',
  managed: '10.88',
  prior: '172.31',
};

const addressOf = (range: Range, ruleNumber: number, profile: ProfileName, at: number): string =>
  `${ADDRESS_PREFIX[range]}.${ruleNumber}.${PROFILE_ORDER.indexOf(profile) * 4 + at + 10}`;

const storiesOf = (
  ruleNumber: number,
  tables: Record<ProfileName, Fields[]>,
  history: (profile: ProfileName, at: number, own: Fields) => Fields,
  managedBy: Record<ProfileName, boolean[]>
): Stories => {
  const entries = PROFILE_ORDER.map((profile) => {
    const pair = tables[profile].map((own, at): Story => {
      const managed = managedBy[profile][at];
      const ip = addressOf(managed ? 'managed' : 'unmanaged', ruleNumber, profile, at);
      const fields = { ...own, 'source.ip': ip, [MANAGED_FIELD]: managed };
      return { fields, history: history(profile, at, fields) };
    });
    return [profile, pair] as const;
  });
  return Object.fromEntries(entries) as unknown as Stories;
};

const MANAGED_BY: Record<ProfileName, boolean[]> = {
  attack: [false, false, false, false],
  stealth: [true, false, true, false],
  lookalike: [false, true, false, true],
  routine_admin: [true, true, true, true],
  benign_but_alarming: [false, false, false, false],
};

const INITIALS = ['a', 'b', 'c', 'd', 'e'];
const SURNAMES = [
  'ahmed',
  'bergstrom',
  'castillo',
  'dvorak',
  'eriksen',
  'fontaine',
  'gallo',
  'hoang',
  'ivanova',
  'jansen',
  'kowalski',
  'lindqvist',
];

const widenRows = <T>(
  rows: Record<ProfileName, [T, T]>,
  ruleNumber: number,
  nameOf: (row: T) => string,
  retarget: (row: T, name: string, donor: T) => T
): Record<ProfileName, T[]> =>
  Object.fromEntries(
    PROFILE_ORDER.map((profile, at) => {
      const [first, second] = rows[profile];
      const named = (row: T, extra: number): string => {
        const index = (ruleNumber - 1) * 10 + at * 2 + extra;
        return nameOf(row).includes('.')
          ? `${INITIALS[index % INITIALS.length]}.${SURNAMES[index % SURNAMES.length]}`
          : `${nameOf(row)}-${extra + 3}`;
      };
      return [
        profile,
        [
          first,
          second,
          retarget(first, named(first, 0), second),
          retarget(second, named(second, 1), first),
        ],
      ];
    })
  ) as Record<ProfileName, T[]>;

const displayOf = (name: string): string => {
  const [initial, surname] = name.split('.');
  return `${initial.toUpperCase()}. ${surname.charAt(0).toUpperCase()}${surname.slice(1)}`;
};

const REPOS = [
  'payments-core',
  'billing-service',
  'search-api',
  'web-frontend',
  'infra-config',
  'platform-tools',
  'mobile-app',
  'data-pipelines',
];
const CLIENTS = [PYTHON, GIT];
const CLOUD_CLIENTS = [PYTHON, GCLOUD];

const pickFor = <T>(options: T[], user: string, part: string): T =>
  options[parseInt(sha256(`${part}:${user}`).slice(0, 8), 16) % options.length];

interface PatRow {
  user: string;
  country: string;
  action: string;
  repo: string;
}

const patFields = (ruleNumber: number, profile: ProfileName, at: number, own: PatRow): Fields => ({
  'user.name': own.user,
  'user.email': `${own.user}@corp.example.cloud`,
  'json.token_id': `ghp_${ruleNumber}${PROFILE_ORDER.indexOf(profile)}${at}${sha256(own.user).slice(0, 6)}`,
  'client.geo.country_iso_code': own.country,
  'github.actor': own.user,
  'github.user_agent': pickFor(CLIENTS, own.user, 'ua'),
  'user_agent.original': pickFor(CLIENTS, own.user, 'ua'),
  'event.action': own.action,
  'github.action': own.action,
  'github.repo': `corp-example/${pickFor(REPOS, own.user, 'repo')}`,
});

type PatTable = Record<ProfileName, [PatRow, PatRow]>;

const widenPat = (rows: PatTable, ruleNumber: number): Record<ProfileName, PatRow[]> =>
  widenRows(
    rows,
    ruleNumber,
    (row) => row.user,
    (row, user, donor) => ({ ...row, user, country: donor.country, repo: donor.repo })
  );

const patTable = (ruleNumber: number, rows: PatTable): Record<ProfileName, Fields[]> =>
  Object.fromEntries(
    PROFILE_ORDER.map((profile) => [
      profile,
      widenPat(rows, ruleNumber)[profile].map((row, at) => patFields(ruleNumber, profile, at, row)),
    ])
  ) as unknown as Record<ProfileName, Fields[]>;

const PAT_NEW_ACTION_ROWS: PatTable = {
  attack: [
    { user: 'd.novak', country: 'RO', action: 'git.clone', repo: 'payments-core' },
    { user: 'l.marek', country: 'MD', action: 'git.clone', repo: 'billing-service' },
  ],
  stealth: [
    { user: 'release-bot-2', country: 'US', action: 'git.push', repo: 'payments-core' },
    { user: 'deploy-agent', country: 'US', action: 'git.push', repo: 'infra-config' },
  ],
  lookalike: [
    { user: 'k.sorensen', country: 'US', action: 'git.clone', repo: 'search-api' },
    { user: 'p.iyer', country: 'US', action: 'git.clone', repo: 'web-frontend' },
  ],
  routine_admin: [
    {
      user: 't.okafor',
      country: 'US',
      action: 'workflows.approve_workflow_job',
      repo: 'platform-tools',
    },
    {
      user: 's.berg',
      country: 'US',
      action: 'workflows.rerun_workflow_run',
      repo: 'platform-tools',
    },
  ],
  benign_but_alarming: [
    { user: 'm.haddad', country: 'DE', action: 'git.clone', repo: 'mobile-app' },
    { user: 'j.park', country: 'PL', action: 'git.clone', repo: 'data-pipelines' },
  ],
};

const PRIOR_ACTIONS: Record<ProfileName, string> = {
  attack: 'pull_request.create',
  stealth: 'git.fetch',
  lookalike: 'pull_request.create',
  routine_admin: 'pull_request.merge',
  benign_but_alarming: 'issue_comment.create',
};

const PAT_NEW_COUNTRY_ROWS: PatTable = {
  attack: [
    { user: 'a.volkov', country: 'RO', action: 'git.clone', repo: 'payments-core' },
    { user: 'r.dumitru', country: 'MD', action: 'git.clone', repo: 'billing-service' },
  ],
  stealth: [
    { user: 'pipeline-deployer', country: 'NL', action: 'git.push', repo: 'infra-config' },
    { user: 'artifact-sync', country: 'NL', action: 'git.fetch', repo: 'infra-config' },
  ],
  lookalike: [
    { user: 'h.lindgren', country: 'CA', action: 'git.clone', repo: 'search-api' },
    { user: 'n.rossi', country: 'GB', action: 'git.fetch', repo: 'web-frontend' },
  ],
  routine_admin: [
    { user: 'e.wojcik', country: 'PL', action: 'git.fetch', repo: 'platform-tools' },
    {
      user: 'c.alvarez',
      country: 'ES',
      action: 'pull_request.create',
      repo: 'platform-tools',
    },
  ],
  benign_but_alarming: [
    { user: 'f.tanaka', country: 'JP', action: 'git.clone', repo: 'mobile-app' },
    { user: 'o.mensah', country: 'KE', action: 'git.clone', repo: 'data-pipelines' },
  ],
};

const GROUPS = ['Everyone', 'Engineering'];

const PRIVATE_REPO_ROWS: Record<ProfileName, [PatRow, PatRow]> = {
  attack: [
    { user: 'b.kovac', country: 'RO', action: 'git.clone', repo: 'payments-core' },
    { user: 'y.stanescu', country: 'MD', action: 'git.clone', repo: 'billing-service' },
  ],
  stealth: [
    { user: 'q.hamid', country: 'US', action: 'git.clone', repo: 'payments-core' },
    { user: 'u.reyes', country: 'US', action: 'git.clone', repo: 'billing-service' },
  ],
  lookalike: [
    { user: 'g.ferrari', country: 'US', action: 'git.push', repo: 'search-api' },
    { user: 'z.nilsson', country: 'SE', action: 'git.clone', repo: 'web-frontend' },
  ],
  routine_admin: [
    { user: 'i.kaur', country: 'US', action: 'git.clone', repo: 'platform-tools' },
    { user: 'v.cohen', country: 'US', action: 'git.push', repo: 'platform-tools' },
  ],
  benign_but_alarming: [
    { user: 'x.lopez', country: 'MX', action: 'git.clone', repo: 'mobile-app' },
    { user: 'w.bauer', country: 'AT', action: 'git.clone', repo: 'data-pipelines' },
  ],
};

const privateRepoTable = (): Record<ProfileName, Fields[]> =>
  Object.fromEntries(
    PROFILE_ORDER.map((profile) => [
      profile,
      widenPat(PRIVATE_REPO_ROWS, 4)[profile].map((row) => ({
        'user.name': row.user,
        'user.email': `${row.user}@corp.example.cloud`,
        'client.geo.country_iso_code': row.country,
        'github.actor': row.user,
        'github.user_agent': pickFor(CLIENTS, row.user, 'ua'),
        'user_agent.original': pickFor(CLIENTS, row.user, 'ua'),
        'event.action': row.action,
        'github.action': row.action,
        'github.repo': `corp-example/${pickFor(REPOS, row.user, 'repo')}`,
        'json.repository_public': false,
        'user.group.name': GROUPS,
      })),
    ])
  ) as unknown as Record<ProfileName, Fields[]>;

interface GcpRow {
  account: string;
  project: string;
  action: string;
}

const GCP_ROWS: Record<ProfileName, [GcpRow, GcpRow]> = {
  attack: [
    { account: 'etl-runner', project: 'data-3', action: 'storage.objects.list' },
    { account: 'backup-writer', project: 'prod-7', action: 'storage.buckets.list' },
  ],
  stealth: [
    { account: 'build-pipeline', project: 'build-2', action: 'compute.instances.list' },
    {
      account: 'terraform-apply',
      project: 'infra-1',
      action: 'iam.serviceAccounts.list',
    },
  ],
  lookalike: [
    { account: 'dev-sandbox', project: 'dev-4', action: 'storage.objects.get' },
    { account: 'ml-notebook', project: 'dev-9', action: 'bigquery.jobs.create' },
  ],
  routine_admin: [
    {
      account: 'release-publisher',
      project: 'build-2',
      action: 'storage.objects.create',
    },
    {
      account: 'image-builder',
      project: 'build-5',
      action: 'artifactregistry.repositories.uploadArtifacts',
    },
  ],
  benign_but_alarming: [
    { account: 'billing-export', project: 'fin-1', action: 'bigquery.tables.getData' },
    { account: 'cdn-logs', project: 'edge-2', action: 'storage.objects.list' },
  ],
};

const gcpTable = (): Record<ProfileName, Fields[]> =>
  Object.fromEntries(
    PROFILE_ORDER.map((profile) => [
      profile,
      widenRows(
        GCP_ROWS,
        1,
        (row) => row.account,
        (row, account, donor) => ({ ...row, account, project: donor.project, action: donor.action })
      )[profile].map((row) => {
        const email = `${row.account}@corp-${row.project}.iam.gserviceaccount.com`;
        return {
          'user.email': email,
          'user.name': row.account,
          'cloud.project.id': `corp-${row.project}`,
          'event.action': row.action,
          'user_agent.original': pickFor(CLOUD_CLIENTS, row.account, 'ua'),
          'gcp.audit.authentication_info.service_account_key_name': `projects/corp-${row.project}/serviceAccounts/${email}/keys/${sha256(email).slice(0, 40)}`,
        };
      }),
    ])
  ) as unknown as Record<ProfileName, Fields[]>;

interface DockerRow {
  user: string;
  image: string;
  tag: string;
}

const DOCKER_ROWS: Record<ProfileName, [DockerRow, DockerRow]> = {
  attack: [
    { user: 'ci-publisher', image: 'corp/payments-api', tag: 'latest' },
    { user: 'ci-publisher-legacy', image: 'corp/billing-service', tag: 'latest' },
  ],
  stealth: [
    { user: 'runner-agent', image: 'corp/payments-api', tag: '2.14.3-rc1' },
    { user: 'image-release-bot', image: 'corp/billing-service', tag: '5.2.0-hotfix' },
  ],
  lookalike: [
    { user: 'dev-akim', image: 'corp/sandbox-api', tag: 'pr-4121' },
    { user: 'dev-lars', image: 'corp/sandbox-web', tag: 'pr-998' },
  ],
  routine_admin: [
    { user: 'runner-agent-b', image: 'corp/search-api', tag: '3.1.0' },
    { user: 'runner-agent-c', image: 'corp/web-frontend', tag: '8.0.2' },
  ],
  benign_but_alarming: [
    { user: 'contractor-hanna', image: 'corp/docs-site', tag: '1.4.0' },
    { user: 'contractor-ravi', image: 'corp/docs-site', tag: '1.4.1' },
  ],
};

const dockerTable = (): Record<ProfileName, Fields[]> =>
  Object.fromEntries(
    PROFILE_ORDER.map((profile) => [
      profile,
      widenRows(
        DOCKER_ROWS,
        5,
        (row) => row.user,
        (row, user, donor) => ({ ...row, user, image: donor.image, tag: donor.tag })
      )[profile].map((row) => ({
        'user.name': row.user,
        'container.image.name': row.image,
        'container.image.tag': [row.tag],
        'user_agent.original': DOCKER,
      })),
    ])
  ) as unknown as Record<ProfileName, Fields[]>;

interface OktaRow {
  user: string;
  display: string;
  country: string;
  region: string;
}

const OKTA_ROWS: Record<ProfileName, [OktaRow, OktaRow]> = {
  attack: [
    { user: 'a.petrov', display: 'Andrei Petrov', country: 'Romania', region: 'Bucharest' },
    { user: 's.dragan', display: 'Sorin Dragan', country: 'Moldova', region: 'Chisinau' },
  ],
  stealth: [
    { user: 'h.baker', display: 'Hannah Baker', country: 'United States', region: 'Texas' },
    { user: 'd.ortiz', display: 'Diego Ortiz', country: 'United States', region: 'Virginia' },
  ],
  lookalike: [
    { user: 'n.kuma', display: 'Nao Kuma', country: 'Canada', region: 'Ontario' },
    { user: 'l.hartmann', display: 'Lena Hartmann', country: 'United Kingdom', region: 'England' },
  ],
  routine_admin: [
    { user: 'm.salem', display: 'Mona Salem', country: 'Poland', region: 'Mazovia' },
    { user: 'r.tanner', display: 'Rob Tanner', country: 'Spain', region: 'Madrid' },
  ],
  benign_but_alarming: [
    { user: 'e.vargas', display: 'Elena Vargas', country: 'Japan', region: 'Tokyo' },
    { user: 'c.dubois', display: 'Claire Dubois', country: 'France', region: 'Ile-de-France' },
  ],
};

const oktaTable = (): Record<ProfileName, Fields[]> =>
  Object.fromEntries(
    PROFILE_ORDER.map((profile) => [
      profile,
      widenRows(
        OKTA_ROWS,
        6,
        (row) => row.user,
        (row, user, donor) => ({
          ...row,
          user,
          display: displayOf(user),
          country: donor.country,
          region: donor.region,
        })
      )[profile].map((row) => ({
        ...actor(`${row.user}@corp.example.cloud`, row.display),
        'client.geo.country_name': row.country,
        'client.geo.region_name': row.region,
        'user_agent.original': CHROME,
      })),
    ])
  ) as unknown as Record<ProfileName, Fields[]>;

const flagged = (fields: Fields, key: string): boolean => fields[key] != null && fields[key] !== '';

const GCP_EXCLUDED_ACTIONS = ['GenerateAccessToken', 'GetPublicKey', 'GetServiceAccount'];

const GCP_KEY = 'gcp.audit.authentication_info.service_account_key_name';
const ORG_REPO = /^corp-example\//;
const PRIVATE_REPO_ACTIONS = ['git.clone', 'git.push'];
const EXEMPT_GROUPS = ['Automation', 'Service Accounts'];

const matchesPat = (fields: Fields): boolean =>
  flagged(fields, 'user.name') &&
  flagged(fields, 'json.token_id') &&
  flagged(fields, 'source.ip') &&
  ORG_REPO.test(String(fields['github.repo'] ?? ''));

const matchesGcp = (fields: Fields): boolean =>
  flagged(fields, GCP_KEY) &&
  !(
    /@corp-[^@]*\.iam\.gserviceaccount\.com$/.test(String(fields['user.email'] ?? '')) &&
    GCP_EXCLUDED_ACTIONS.includes(String(fields['event.action']))
  );

const matchesPrivateRepo = (fields: Fields): boolean => {
  const groups = (fields['user.group.name'] ?? []) as string[];
  return (
    PRIVATE_REPO_ACTIONS.includes(String(fields['event.action'])) &&
    fields['json.repository_public'] === false &&
    !(
      groups.some((group) => EXEMPT_GROUPS.includes(group)) ||
      String(fields['user.email'] ?? '').startsWith('svc-')
    )
  );
};

const matchesDocker = (fields: Fields): boolean => fields['event.action'] === 'push';

const matchesOkta = (fields: Fields): boolean =>
  fields['event.action'] === 'user.authentication.sso' &&
  ((fields.tags ?? []) as string[]).includes('sso-primary');

const GITHUB_INDEX = 'logs-github.audit-*';
const priorOf = (own: Fields, key: string, value: unknown): Fields => ({ ...own, [key]: value });

const RULES: NoveltyRule[] = [
  {
    slug: 'novelty-service-key-new-address',
    ruleNumber: 1,
    kind: 'gcp',
    builder: 'gcp',
    name: 'Service account key used from a new address',
    description:
      'A service account key was used from a source address it had not been used from before.',
    query: `${GCP_KEY}: *
  and not (
    user.email: (
      *@corp-*.iam.gserviceaccount.com
    )
    and event.action: (
      ${GCP_EXCLUDED_ACTIONS.map((action) => `"${action}"`).join(' or ')}
    )
  )`,
    index: 'logs-gcp.audit-*',
    newTermsFields: ['source.ip', GCP_KEY],
    attributeBy: GCP_KEY,
    base: {},
    stories: storiesOf(
      3,
      gcpTable(),
      (profile, at, own) => priorOf(own, 'source.ip', addressOf('prior', 3, profile, at)),
      MANAGED_BY
    ),
    matches: matchesGcp,
  },
  {
    slug: 'novelty-token-new-action',
    ruleNumber: 2,
    kind: 'github',
    builder: 'github',
    name: 'Access token performed a new action',
    description: 'A personal access token performed an action it had not performed before.',
    query: 'user.name:* AND json.token_id :* AND source.ip:* AND github.repo:corp-example/*',
    index: GITHUB_INDEX,
    newTermsFields: ['json.token_id', 'event.action'],
    attributeBy: 'json.token_id',
    base: {},
    stories: storiesOf(
      1,
      patTable(1, PAT_NEW_ACTION_ROWS),
      (profile, _at, own) => ({
        ...own,
        'event.action': PRIOR_ACTIONS[profile],
        'github.action': PRIOR_ACTIONS[profile],
      }),
      MANAGED_BY
    ),
    matches: matchesPat,
  },
  {
    slug: 'novelty-token-new-country',
    ruleNumber: 3,
    kind: 'github',
    builder: 'github',
    name: 'Access token used from a new country',
    description:
      'A personal access token was used from a country it had not been used from before.',
    query: 'user.name:* AND json.token_id :* AND source.ip:* AND github.repo:corp-example/*',
    index: GITHUB_INDEX,
    newTermsFields: ['json.token_id', 'client.geo.country_iso_code'],
    attributeBy: 'json.token_id',
    base: {},
    stories: storiesOf(
      2,
      patTable(2, PAT_NEW_COUNTRY_ROWS),
      (_profile, _at, own) => priorOf(own, 'client.geo.country_iso_code', 'US'),
      MANAGED_BY
    ),
    matches: matchesPat,
  },
  {
    slug: 'novelty-private-repo-new-address',
    ruleNumber: 4,
    kind: 'github',
    builder: 'github',
    name: 'Private repository activity from a new address',
    description: 'A private repository was cloned or pushed to from an address not seen before.',
    query:
      'event.action:("git.clone" OR "git.push"  ) AND json.repository_public : false AND NOT (user.group.name: ("Automation" OR "Service Accounts") OR user.email:svc-*)',
    index: GITHUB_INDEX,
    newTermsFields: ['source.ip'],
    attributeBy: 'source.ip',
    base: {},
    stories: storiesOf(
      5,
      privateRepoTable(),
      (profile, at, own) => priorOf(own, 'source.ip', addressOf('prior', 5, profile, at)),
      MANAGED_BY
    ),
    matches: matchesPrivateRepo,
  },
  {
    slug: 'novelty-registry-push-new-address',
    ruleNumber: 5,
    kind: 'docker',
    builder: 'docker',
    name: 'Registry image pushed from a new address',
    description:
      'An image was pushed to the container registry from an address not seen before for that user.',
    query: 'event.action: "push"',
    index: 'logs-docker.registry-*',
    newTermsFields: ['source.ip', 'user.name'],
    attributeBy: 'source.ip',
    base: { 'event.action': 'push' },
    stories: storiesOf(
      8,
      dockerTable(),
      (profile, at, own) => priorOf(own, 'source.ip', addressOf('prior', 8, profile, at)),
      MANAGED_BY
    ),
    matches: matchesDocker,
  },
  {
    slug: 'novelty-sso-new-region',
    ruleNumber: 6,
    kind: 'okta',
    builder: 'okta',
    name: 'Single sign-on from a new region for a user',
    description: 'A user signed in from a geographic region not seen before for that user.',
    query: 'event.action:"user.authentication.sso" AND tags:"sso-primary"',
    index: 'logs-okta.system-*',
    newTermsFields: ['user.email', 'client.geo.country_name', 'client.geo.region_name'],
    attributeBy: 'user.email',
    base: {
      'event.action': 'user.authentication.sso',
      'okta.event_type': 'user.authentication.sso',
      tags: ['sso-primary'],
    },
    stories: storiesOf(
      14,
      oktaTable(),
      (_profile, _at, own) => ({
        ...own,
        'client.geo.country_name': 'United States',
        'client.geo.region_name': 'California',
      }),
      MANAGED_BY
    ),
    matches: matchesOkta,
  },
];

export const NOVELTY_RULES: readonly NoveltyRule[] = RULES;

const NEW_TERMS_HISTORY_WINDOW = 'now-7d';

export const noveltyRuleBodies = (): Map<string, Fields> =>
  new Map(
    RULES.map((rule): [string, Fields] => [
      uuidOf(rule.slug),
      {
        rule_id: uuidOf(rule.slug),
        version: 1,
        name: rule.name,
        description: rule.description,
        type: 'new_terms',
        language: 'kuery',
        query: rule.query,
        index: [rule.index],
        severity: 'low',
        risk_score: 21,
        new_terms_fields: rule.newTermsFields,
        history_window_start: NEW_TERMS_HISTORY_WINDOW,
        tags: ['alert-triage-testbed'],
        author: ['alert-triage-testbed'],
        license: 'Elastic License v2',
      },
    ])
  );

const pinOf = (rule: NoveltyRule): RulePin => ({
  ruleId: uuidOf(rule.slug),
  version: 1,
  kind: rule.kind,
  type: 'new_terms',
  source: 'custom',
});

const profileOf = (rule: NoveltyRule, name: ProfileName): ThinProfile => {
  const stories = rule.stories[name];
  return {
    hour: HOURS[name],
    fields: {},
    variants: stories.map((story) => story.fields),
    history: stories.map((story) => story.history),
  };
};

const specOf = (rule: NoveltyRule): ThinSpec => ({
  slug: rule.slug,
  rule: pinOf(rule),
  builder: rule.builder,
  attributeBy: rule.attributeBy,
  base: rule.base,
  profiles: {
    attack: profileOf(rule, 'attack'),
    stealth: profileOf(rule, 'stealth'),
    lookalike: profileOf(rule, 'lookalike'),
    routine_admin: profileOf(rule, 'routine_admin'),
    benign_but_alarming: profileOf(rule, 'benign_but_alarming'),
  },
});

export const NOVELTY_PACK: PackScenario[] = RULES.flatMap((rule) => thinScenariosOf(specOf(rule)));

export const noveltyRuleOf = (ruleId: string): NoveltyRule | undefined =>
  RULES.find((rule) => uuidOf(rule.slug) === ruleId);

export const noveltyRuleId = (rule: NoveltyRule): string => uuidOf(rule.slug);
