/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import type { Burst, BurstLimits, Fields, PackScenario, RulePin, SourceBuilder } from '../pack';
import { actor, changedAcross, CHROME, countryNameOf, OKTA_CLIENT, TWINS } from './cloud_pack';
import type { ProfileName } from './cloud_pack';
import { alertKeyOf } from '../render';

export interface ThinProfile {
  hour: number;
  fields: Fields;
  variants: Fields[];
  burst?: Burst;
  history?: Fields[];
}

export interface ThinSpec {
  slug: string;
  rule: RulePin;
  builder: SourceBuilder;
  attributeBy?: string;
  limits?: BurstLimits;
  base: Fields;
  alertKeys?: Record<string, string>;
  countKey?: string;
  repeatFields?: Fields;
  profiles: Record<ProfileName, ThinProfile>;
}

const COUNT_FIELD = 'burst.count';

const viewsOf = (spec: ThinSpec, profile: ThinProfile): Fields[] =>
  profile.variants.map((variant) => ({
    ...spec.base,
    ...profile.fields,
    ...variant,
    ...(profile.burst ? { [COUNT_FIELD]: profile.burst.count } : {}),
  }));

const indicatorsOf = (spec: ThinSpec, base: ThinProfile, edited: ThinProfile): string[] => {
  const mapped = changedAcross(viewsOf(spec, base), viewsOf(spec, edited)).map((key) =>
    key === COUNT_FIELD ? spec.countKey : spec.alertKeys ? spec.alertKeys[key] : key
  );
  return [...new Set(mapped.filter((key): key is string => Boolean(key)).map(alertKeyOf))].sort();
};

export const thinScenariosOf = (spec: ThinSpec): PackScenario[] => {
  const scenarioOf = (
    id: string,
    name: ProfileName,
    extra: Partial<PackScenario>
  ): PackScenario => {
    const profile = spec.profiles[name];
    return {
      id,
      rule: spec.rule,
      builder: spec.builder,
      truth: 'attack',
      provenance: 'llm-drafted',
      variantKind: 'base',
      fields: { ...spec.base, ...profile.fields },
      changedIndicators: [],
      hour: profile.hour,
      variants: profile.variants,
      ...(profile.burst ? { burst: profile.burst } : {}),
      ...(profile.history ? { history: profile.history } : {}),
      ...(spec.attributeBy ? { attributeBy: spec.attributeBy } : {}),
      ...(spec.limits ? { burstLimits: spec.limits } : {}),
      ...(spec.repeatFields ? { repeatFields: spec.repeatFields } : {}),
      ...extra,
    };
  };
  const attackId = `${spec.slug}-attack`;
  return [
    scenarioOf(attackId, 'attack', {}),
    scenarioOf(`${attackId}-stealth`, 'stealth', {}),
    ...TWINS.map(([name, kind]) =>
      scenarioOf(`${spec.slug}-twin-${kind}`, name, {
        truth: 'benign',
        variantKind: kind,
        twinClass: 'hard',
        baseScenarioId: attackId,
        changedIndicators: indicatorsOf(spec, spec.profiles.attack, spec.profiles[name]),
      })
    ),
  ];
};

export const pin = (
  ruleId: string,
  version: number,
  kind: RulePin['kind'],
  type: RulePin['type'],
  aggregation = false
): RulePin => ({ ruleId, version, kind, type, ...(aggregation ? { aggregation } : {}) });

const THRESHOLD_COUNT = 'kibana.alert.threshold_result.count';
const AGENT = { 'agent.id': '7f2c1e0a-5b3d-4c8e-9a1f-0d2b4c6e8a10' };

export const gh = (name: string, ip: string, country: string, agent: string): Fields => ({
  'github.actor': name,
  'github.actor_is_bot': false,
  'github.actor_ip': ip,
  'github.actor_location.ip': ip,
  'github.actor_location.country_name': countryNameOf(country),
  'github.user_agent': agent,
  'user.name': name,
  'user.email': `${name}@corp.example.cloud`,
  'source.ip': ip,
  'user_agent.original': agent,
});

const pullRequests = (repo: string, agent: string): Fields => ({
  'github.repo': `corp-example/${repo}`,
  'github.pull_request_url': `https://github.com/corp-example/${repo}/pull/{i}`,
  'github.user_agent': agent,
});

const CLASSIC_TOKEN = 'personal access token (classic)';

const ACCESS_OF_AGENT = (agent: string): string =>
  agent.startsWith('git/')
    ? 'personal access token (fine-grained)'
    : agent.startsWith('python-requests') || agent.startsWith('Go-http-client')
    ? CLASSIC_TOKEN
    : 'OAuth access token';

export const withAccess = (fields: Fields, access?: string): Fields => {
  const login = String(fields['github.actor']);
  const token = Array.from(login).reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 1e9, 7);
  return {
    ...fields,
    'github.programmatic_access_type':
      access ?? ACCESS_OF_AGENT(String(fields['github.user_agent'])),
    'github.token_id': 1e9 + token,
    'github.hashed_token': createHash('sha256').update(`${login}:${token}`).digest('base64'),
  };
};

export const ipHistory = (ip: string): Fields => ({ 'github.actor_ip': ip, 'source.ip': ip });

const agentHistory = (agent: string): Fields => ({
  'github.user_agent': agent,
  'user_agent.original': agent,
});

const oktaActor = (alternateId: string, display: string, id: string): Fields => ({
  ...actor(alternateId, display),
  'okta.actor.id': id,
});

const OKTA_PASSWORD_RESET: ThinSpec = {
  slug: 'okta-password-reset-burst',
  rule: pin('e90ee3af-45fc-432e-a850-4a58cf14a457', 419, 'okta', 'threshold'),
  builder: 'okta',
  limits: { minCount: 5, maxSpreadSeconds: 3300 },
  attributeBy: 'okta.actor.alternate_id',
  base: {
    'event.action': 'system.email.password_reset.sent_message',
    'okta.event_type': 'system.email.password_reset.sent_message',
  },
  alertKeys: { 'okta.actor.alternate_id': 'okta.actor.alternate_id' },
  countKey: THRESHOLD_COUNT,
  profiles: {
    attack: {
      hour: 3,
      fields: OKTA_CLIENT('198.51.100.50', 'RU', 'Moscow', true, 'python-requests/2.31.0'),
      burst: { count: 14, spreadSeconds: 420 },
      variants: [
        actor('cfo.office@corp.example.cloud', 'CFO Office'),
        actor('treasury.lead@corp.example.cloud', 'Treasury Lead'),
      ],
    },
    stealth: {
      hour: 22,
      fields: OKTA_CLIENT('203.0.113.77', 'US', 'Columbus', true, CHROME),
      burst: { count: 5, spreadSeconds: 3300 },
      variants: [
        actor('payroll.manager@corp.example.cloud', 'Payroll Manager'),
        actor('it.admin.backup@corp.example.cloud', 'IT Admin Backup'),
      ],
    },
    lookalike: {
      hour: 11,
      fields: OKTA_CLIENT('192.0.2.60', 'US', 'Austin', false, CHROME),
      burst: { count: 6, spreadSeconds: 1800 },
      variants: [
        actor('dana.whitfield@corp.example.cloud', 'Dana Whitfield'),
        actor('raj.patel@corp.example.cloud', 'Raj Patel'),
      ],
    },
    routine_admin: {
      hour: 15,
      fields: OKTA_CLIENT('192.0.2.70', 'US', 'Austin', false, CHROME),
      burst: { count: 8, spreadSeconds: 3300 },
      variants: [
        actor('contractor.batch1@corp.example.cloud', 'Contractor Batch 1'),
        actor('contractor.batch2@corp.example.cloud', 'Contractor Batch 2'),
      ],
    },
    benign_but_alarming: {
      hour: 5,
      fields: OKTA_CLIENT('203.0.113.90', 'IN', 'Pune', false, 'okta-cli/2.1.0'),
      burst: { count: 7, spreadSeconds: 3300 },
      variants: [
        actor('new.hire.0113@corp.example.cloud', 'New Hire 0113'),
        actor('new.hire.0114@corp.example.cloud', 'New Hire 0114'),
      ],
    },
  },
};

const OKTA_SESSIONS: ThinSpec = {
  slug: 'okta-multiple-sessions',
  rule: pin('621e92b6-7e54-11ee-bdc0-f661ea17fbcd', 212, 'okta', 'threshold'),
  builder: 'okta',
  limits: { minCount: 3, maxSpreadSeconds: 300 },
  attributeBy: 'okta.actor.id',
  base: {
    'event.action': 'user.session.start',
    'okta.event_type': 'user.session.start',
    'okta.authentication_context.external_session_id': 'idx-{i}-5f2a9c',
  },
  alertKeys: { 'okta.actor.id': 'okta.actor.id' },
  countKey: THRESHOLD_COUNT,
  profiles: {
    attack: {
      hour: 4,
      fields: OKTA_CLIENT('198.51.100.52', 'BR', 'Sao Paulo', true, 'curl/8.4.0'),
      burst: { count: 9, spreadSeconds: 300 },
      variants: [
        oktaActor('e.vasquez@corp.example.cloud', 'Elena Vasquez', '00uAEXATK0001'),
        oktaActor('l.okafor@corp.example.cloud', 'Lisa Okafor', '00uAEXATK0002'),
      ],
    },
    stealth: {
      hour: 23,
      fields: OKTA_CLIENT('203.0.113.79', 'US', 'Dayton', true, CHROME),
      burst: { count: 3, spreadSeconds: 300 },
      variants: [
        oktaActor('m.sullivan@corp.example.cloud', 'Marcus Sullivan', '00uAEXSTL0001'),
        oktaActor('j.tanaka@corp.example.cloud', 'Jun Tanaka', '00uAEXSTL0002'),
      ],
    },
    lookalike: {
      hour: 10,
      fields: OKTA_CLIENT('192.0.2.61', 'US', 'Austin', false, CHROME),
      burst: { count: 3, spreadSeconds: 300 },
      variants: [
        oktaActor('a.novak@corp.example.cloud', 'Anya Novak', '00uAEXLAL0001'),
        oktaActor('s.brooks@corp.example.cloud', 'Sam Brooks', '00uAEXLAL0002'),
      ],
    },
    routine_admin: {
      hour: 9,
      fields: OKTA_CLIENT('192.0.2.71', 'US', 'Austin', false, CHROME),
      burst: { count: 4, spreadSeconds: 300 },
      variants: [
        oktaActor('it-admin@corp.example.cloud', 'Mike Torres', '00uAEXADM0001'),
        oktaActor('sec-admin@corp.example.cloud', 'Dana Whitfield', '00uAEXADM0002'),
      ],
    },
    benign_but_alarming: {
      hour: 6,
      fields: OKTA_CLIENT('203.0.113.91', 'IN', 'Bengaluru', false, 'okta-cli/2.1.0'),
      burst: { count: 5, spreadSeconds: 300 },
      variants: [
        oktaActor('qa-bot@corp.example.cloud', 'QA Automation', '00uAEXBOT0001'),
        oktaActor('load-test@corp.example.cloud', 'Load Test Runner', '00uAEXBOT0002'),
      ],
    },
  },
};

const AWS_ASSUME_ROLE_POLICY: ThinSpec = {
  slug: 'aws-assume-role-policy-failures',
  rule: pin('ea248a02-bc47-4043-8e94-2885b19b2636', 217, 'aws', 'threshold'),
  builder: 'aws',
  limits: { minCount: 25, maxSpreadSeconds: 60 },
  attributeBy: 'user.name',
  base: {
    'event.provider': 'iam.amazonaws.com',
    'event.action': 'UpdateAssumeRolePolicy',
    'event.outcome': 'failure',
    'aws.cloudtrail.error_code': 'MalformedPolicyDocumentException',
    'aws.cloudtrail.request_parameters': '{roleName=svc-role-{i}}',
    'aws.cloudtrail.user_identity.type': 'IAMUser',
  },
  alertKeys: {
    'user.name': 'user.name',
    'source.ip': 'source.ip',
    'cloud.account.id': 'cloud.account.id',
  },
  countKey: THRESHOLD_COUNT,
  profiles: {
    attack: {
      hour: 3,
      fields: {
        'source.ip': '198.51.100.23',
        'user_agent.original': 'Boto3/1.34.40 Python/3.11.4',
      },
      burst: { count: 40, spreadSeconds: 60 },
      variants: [{ 'user.name': 'svc-reporting-legacy' }, { 'user.name': 'backup-admin-tmp' }],
    },
    stealth: {
      hour: 2,
      fields: { 'source.ip': '198.51.100.77', 'user_agent.original': 'aws-cli/2.15.17' },
      burst: { count: 26, spreadSeconds: 60 },
      variants: [{ 'user.name': 'ci-deployer' }, { 'user.name': 'build-agent-04' }],
    },
    lookalike: {
      hour: 14,
      fields: { 'source.ip': '192.0.2.40', 'user_agent.original': 'Terraform/1.7.0' },
      burst: { count: 30, spreadSeconds: 60 },
      variants: [{ 'user.name': 'tf-runner' }, { 'user.name': 'tf-runner-staging' }],
    },
    routine_admin: {
      hour: 10,
      fields: { 'source.ip': '192.0.2.115', 'user_agent.original': 'console.amazonaws.com' },
      burst: { count: 27, spreadSeconds: 60 },
      variants: [
        { 'user.name': 'priya.nair@corp.example.cloud' },
        { 'user.name': 'omar.haddad@corp.example.cloud' },
      ],
    },
    benign_but_alarming: {
      hour: 4,
      fields: {
        'source.ip': '203.0.113.58',
        'user_agent.original': 'Boto3/1.34.40 Python/3.11.4 kali-amd64',
      },
      burst: { count: 35, spreadSeconds: 60 },
      variants: [{ 'user.name': 'pentest-svc' }, { 'user.name': 'pentest-svc-2' }],
    },
  },
};

const GH_PR_CLOSE: ThinSpec = {
  slug: 'github-pull-requests-closed',
  rule: pin('098bd5cc-fd55-438f-b354-7d6cd9856a08', 5, 'github', 'esql', true),
  builder: 'github',
  limits: { minCount: 10, maxSpreadSeconds: 60 },
  attributeBy: 'user.name',
  base: {
    ...AGENT,
    'event.action': 'pull_request.close',
    'github.category': 'pull_request',
  },
  alertKeys: {
    'user.name': 'Esql.user_name_values',
    'github.repo': 'Esql.github_repo_values',
    'github.user_agent': 'Esql.github_user_agent_values',
  },
  countKey: 'Esql.document_count',
  profiles: {
    attack: {
      hour: 2,
      fields: pullRequests('payments-core', 'python-requests/2.31.0'),
      burst: { count: 18, spreadSeconds: 60 },
      variants: [{ 'user.name': 'mkessler-dev' }, { 'user.name': 'dev-contractor-42' }],
    },
    stealth: {
      hour: 21,
      fields: pullRequests('platform-api', CHROME),
      burst: { count: 10, spreadSeconds: 60 },
      variants: [{ 'user.name': 'platform-admin' }, { 'user.name': 'infra-lead' }],
    },
    lookalike: {
      hour: 13,
      fields: pullRequests('web-app', 'GitHub-Hookshot/a1b2c3d'),
      burst: { count: 14, spreadSeconds: 60 },
      variants: [{ 'user.name': 'stale-bot' }, { 'user.name': 'renovate-cleanup-bot' }],
    },
    routine_admin: {
      hour: 10,
      fields: pullRequests('mobile-app', CHROME),
      burst: { count: 11, spreadSeconds: 60 },
      variants: [{ 'user.name': 'priya-nair' }, { 'user.name': 'omar-haddad' }],
    },
    benign_but_alarming: {
      hour: 6,
      fields: pullRequests('legacy-billing', 'octokit.js/20.0.1'),
      burst: { count: 25, spreadSeconds: 60 },
      variants: [{ 'user.name': 'migration-svc' }, { 'user.name': 'archive-svc' }],
    },
  },
};

const GH_FORCE_PUSH: ThinSpec = {
  slug: 'github-protected-branch-force-pushes',
  rule: pin('0428c618-27f5-4d94-99e6-b254585aba69', 204, 'github', 'esql', true),
  builder: 'github',
  limits: { minCount: 10, maxSpreadSeconds: 60 },
  attributeBy: 'user.name',
  base: {
    ...AGENT,
    'event.action': 'protected_branch.policy_override',
    'github.category': 'protected_branch',
    'github.reasons.code': ['force_push'],
    'github.reasons.message': ['Cannot force-push to this branch'],
    'github.overridden_codes': ['review_required'],
  },
  alertKeys: {
    'user.name': 'Esql.user_name_values',
    'github.repo': 'Esql.github_repo_values',
    'github.overridden_codes': 'Esql.github_overridden_codes_values',
  },
  countKey: 'Esql.event_count',
  profiles: {
    attack: {
      hour: 3,
      fields: { 'github.repo': 'corp-example/payments-core' },
      burst: { count: 15, spreadSeconds: 60 },
      variants: [{ 'user.name': 'dev-contractor-43' }, { 'user.name': 'ext-reviewer-9' }],
    },
    stealth: {
      hour: 22,
      fields: { 'github.repo': 'corp-example/infra-config' },
      burst: { count: 10, spreadSeconds: 60 },
      variants: [{ 'user.name': 'platform-admin' }, { 'user.name': 'sre-lead' }],
    },
    lookalike: {
      hour: 12,
      fields: {
        'github.repo': 'corp-example/web-app',
        'github.overridden_codes': ['status_checks_required'],
      },
      burst: { count: 12, spreadSeconds: 60 },
      variants: [{ 'user.name': 'renovate-bot' }, { 'user.name': 'dependabot-sync' }],
    },
    routine_admin: {
      hour: 11,
      fields: { 'github.repo': 'corp-example/release-tooling' },
      burst: { count: 10, spreadSeconds: 60 },
      variants: [{ 'user.name': 'release-engineer' }, { 'user.name': 'release-engineer-2' }],
    },
    benign_but_alarming: {
      hour: 5,
      fields: { 'github.repo': 'corp-example/legacy-billing' },
      burst: { count: 11, spreadSeconds: 60 },
      variants: [{ 'user.name': 'secops-cleanup' }, { 'user.name': 'secops-cleanup-2' }],
    },
  },
};

const AWS_STS_ENUMERATION: ThinSpec = {
  slug: 'aws-sts-caller-identity-sweep',
  rule: pin('dad4a0c7-f529-4d3d-b4f0-a2c97b8f7dfa', 1, 'aws', 'esql', true),
  builder: 'aws',
  limits: { minCount: 3, maxSpreadSeconds: 300 },
  attributeBy: 'source.ip',
  base: {
    'event.provider': 'sts.amazonaws.com',
    'event.action': 'GetCallerIdentity',
    'aws.cloudtrail.user_identity.type': 'IAMUser',
    'user.name': 'svc-account-{i}',
    'aws.cloudtrail.user_identity.arn': 'arn:aws:iam::123456789012:user/svc-account-{i}',
  },
  alertKeys: {
    'source.ip': 'source.ip',
    'source.as.organization.name': 'source.as.organization.name',
    'user_agent.original': 'Esql.user_agent_original_values',
  },
  countKey: 'Esql.user_name_count_distinct',
  profiles: {
    attack: {
      hour: 3,
      fields: {
        'source.as.organization.name': 'Example Hosting Ltd',
        'user_agent.original': 'Boto3/1.34.40 Python/3.11.4',
      },
      burst: { count: 6, spreadSeconds: 90 },
      variants: [{ 'source.ip': '198.51.100.77' }, { 'source.ip': '198.51.100.141' }],
    },
    stealth: {
      hour: 2,
      fields: {
        'source.as.organization.name': 'Example VPN Services',
        'user_agent.original': 'aws-cli/2.15.17',
      },
      burst: { count: 3, spreadSeconds: 300 },
      variants: [{ 'source.ip': '198.51.100.78' }, { 'source.ip': '198.51.100.79' }],
    },
    lookalike: {
      hour: 14,
      fields: {
        'source.as.organization.name': 'Example Corporate Networks',
        'user_agent.original': 'aws-sdk-go/1.50.0',
      },
      burst: { count: 5, spreadSeconds: 120 },
      variants: [{ 'source.ip': '192.0.2.70' }, { 'source.ip': '192.0.2.72' }],
    },
    routine_admin: {
      hour: 10,
      fields: {
        'source.as.organization.name': 'Example Corporate Networks',
        'user_agent.original': 'aws-cli/2.15.17',
      },
      burst: { count: 8, spreadSeconds: 300 },
      variants: [{ 'source.ip': '192.0.2.71' }, { 'source.ip': '192.0.2.73' }],
    },
    benign_but_alarming: {
      hour: 5,
      fields: {
        'source.as.organization.name': 'Example Partner ISP',
        'user_agent.original': 'Boto3/1.34.40 Python/3.11.4',
      },
      burst: { count: 4, spreadSeconds: 300 },
      variants: [{ 'source.ip': '203.0.113.70' }, { 'source.ip': '203.0.113.72' }],
    },
  },
};

export const GH_NEW_IP: ThinSpec = {
  slug: 'github-new-actor-ip',
  rule: pin('3af4cb9b-973f-4c54-be2b-7623c0e21b2b', 208, 'github', 'new_terms'),
  builder: 'github',
  base: {
    ...AGENT,
    'event.action': 'git.clone',
    'github.action': 'git.clone',
    'github.repo': 'corp-example/payments-core',
    'github.repository_public': false,
  },
  repeatFields: { 'github.actor_ip': '10.81.{slot}.{n}', 'source.ip': '10.81.{slot}.{n}' },
  profiles: {
    attack: {
      hour: 2,
      fields: { 'github.user_agent': 'python-requests/2.31.0' },
      variants: [
        withAccess(gh('ext-dev-71', '198.51.100.61', 'RO', 'python-requests/2.31.0')),
        withAccess(gh('ext-dev-72', '198.51.100.62', 'MD', 'python-requests/2.31.0')),
      ],
      history: [ipHistory('192.0.2.30'), ipHistory('192.0.2.31')],
    },
    stealth: {
      hour: 21,
      fields: { 'github.user_agent': CHROME },
      variants: [
        withAccess(gh('build-admin', '203.0.113.141', 'US', CHROME)),
        withAccess(gh('ops-lead', '203.0.113.142', 'US', CHROME)),
      ],
      history: [ipHistory('192.0.2.85'), ipHistory('192.0.2.87')],
    },
    lookalike: {
      hour: 13,
      fields: { 'github.user_agent': 'git/2.43.0' },
      variants: [
        withAccess(gh('release-mgr', '192.0.2.130', 'US', 'git/2.43.0'), CLASSIC_TOKEN),
        withAccess(gh('release-mgr-2', '192.0.2.131', 'US', 'git/2.43.0'), CLASSIC_TOKEN),
      ],
      history: [ipHistory('192.0.2.82'), ipHistory('192.0.2.83')],
    },
    routine_admin: {
      hour: 10,
      fields: { 'github.user_agent': CHROME },
      variants: [
        withAccess(gh('a-chen', '192.0.2.140', 'US', CHROME)),
        withAccess(gh('b-ortiz', '192.0.2.141', 'US', CHROME)),
      ],
      history: [ipHistory('192.0.2.122'), ipHistory('192.0.2.123')],
    },
    benign_but_alarming: {
      hour: 6,
      fields: { 'github.user_agent': 'git/2.43.0' },
      variants: [
        withAccess(gh('m-lindqvist', '203.0.113.150', 'DE', 'git/2.43.0')),
        withAccess(gh('new-hire-qa', '203.0.113.151', 'PL', 'git/2.43.0')),
      ],
      history: [ipHistory('192.0.2.124'), ipHistory('192.0.2.125')],
    },
  },
};

const FIREFOX = (version: number): string =>
  `Mozilla/5.0 (X11; Linux x86_64; rv:${version}.0) Gecko/20100101 Firefox/${version}.0`;
const CHROME_VERSION = (version: number): string =>
  `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version}.0.0.0 Safari/537.36`;

const GH_BRANCH_PROTECTION_UA: ThinSpec = {
  slug: 'github-branch-protection-new-agent',
  rule: pin('07639887-da3a-4fbf-9532-8ce748ff8c50', 214, 'github', 'new_terms'),
  builder: 'github',
  base: {
    ...AGENT,
    'event.action': 'protected_branch.destroy',
    'github.category': 'protected_branch',
    'github.repo': 'corp-example/payments-core',
  },
  profiles: {
    attack: {
      hour: 3,
      fields: {},
      variants: [
        { ...gh('dev-contractor-42', '198.51.100.31', 'RO', 'python-requests/2.31.0') },
        { ...gh('dev-contractor-43', '198.51.100.33', 'MD', 'Go-http-client/1.1') },
      ],
      history: [
        { 'user_agent.original': CHROME_VERSION(119) },
        { 'user_agent.original': CHROME_VERSION(118) },
      ],
    },
    stealth: {
      hour: 22,
      fields: {},
      variants: [
        gh('platform-admin', '203.0.113.41', 'US', FIREFOX(121)),
        gh('infra-lead', '203.0.113.43', 'US', FIREFOX(122)),
      ],
      history: [
        { 'user_agent.original': CHROME_VERSION(120) },
        { 'user_agent.original': CHROME_VERSION(117) },
      ],
    },
    lookalike: {
      hour: 13,
      fields: {},
      variants: [
        gh('release-engineer', '192.0.2.80', 'US', 'terraform-provider-github/6.0.1'),
        gh('release-engineer-2', '192.0.2.81', 'US', 'Terraform/1.7.0 (+https://www.terraform.io)'),
      ],
      history: [
        { 'user_agent.original': CHROME_VERSION(116) },
        { 'user_agent.original': CHROME_VERSION(115) },
      ],
    },
    routine_admin: {
      hour: 10,
      fields: {},
      variants: [
        gh('priya-nair', '192.0.2.120', 'US', CHROME_VERSION(121)),
        gh('omar-haddad', '192.0.2.121', 'US', `${CHROME_VERSION(121)} Edg/121.0.0.0`),
      ],
      history: [
        { 'user_agent.original': CHROME_VERSION(114) },
        { 'user_agent.original': CHROME_VERSION(113) },
      ],
    },
    benign_but_alarming: {
      hour: 6,
      fields: {},
      variants: [
        gh('tomas-berg', '203.0.113.58', 'DE', 'GitHubDesktop/3.3.5 (darwin; arm64)'),
        gh('new-hire-sre', '203.0.113.95', 'PL', 'GitHub CLI 2.43.0'),
      ],
      history: [
        { 'user_agent.original': CHROME_VERSION(112) },
        { 'user_agent.original': CHROME_VERSION(111) },
      ],
    },
  },
};

const GH_TOKEN_UA: ThinSpec = {
  slug: 'github-token-new-user-agent',
  rule: pin('702f8d5d-04be-4ef6-a2be-4a3a331530ca', 2, 'github', 'new_terms'),
  builder: 'github',
  base: {
    ...AGENT,
    'event.action': 'git.clone',
    'github.action': 'git.clone',
    'github.repo': 'corp-example/payments-core',
    'github.repository_public': false,
    'github.programmatic_access_type': 'Fine-grained personal access token',
  },
  profiles: {
    attack: {
      hour: 3,
      fields: { 'github.hashed_token': 'tok-a1b2c3d4e5f6' },
      variants: [
        gh('svc-ci-legacy', '198.51.100.35', 'RO', 'python-requests/2.31.0'),
        gh('svc-deploy-old', '198.51.100.37', 'UA', 'libgit2/1.7.1'),
      ],
      history: [agentHistory('git/2.40.0'), agentHistory('git/2.39.2')],
    },
    stealth: {
      hour: 23,
      fields: { 'github.hashed_token': 'tok-b2c3d4e5f6a1' },
      variants: [
        gh('data-eng-bot', '203.0.113.45', 'US', 'git/2.43.0 (stealth-mirror)'),
        gh('analytics-sync', '203.0.113.47', 'US', 'git/2.42.1 (stealth-mirror)'),
      ],
      history: [agentHistory('git/2.38.0'), agentHistory('git/2.37.1')],
    },
    lookalike: {
      hour: 12,
      fields: { 'github.hashed_token': 'tok-c3d4e5f6a1b2' },
      variants: [
        gh('ci-runner', '192.0.2.90', 'US', 'GitHub-Actions-Runner/2.314.1'),
        gh('ci-runner-staging', '192.0.2.92', 'US', 'GitHub-Actions-Runner/2.313.0'),
      ],
      history: [agentHistory('git/2.36.0'), agentHistory('git/2.35.1')],
    },
    routine_admin: {
      hour: 9,
      fields: { 'github.hashed_token': 'tok-d4e5f6a1b2c3' },
      variants: [
        gh('priya-nair', '192.0.2.126', 'US', 'git/2.44.0'),
        gh('omar-haddad', '192.0.2.127', 'US', 'git/2.45.0'),
      ],
      history: [agentHistory('git/2.34.1'), agentHistory('git/2.33.0')],
    },
    benign_but_alarming: {
      hour: 5,
      fields: { 'github.hashed_token': 'tok-e5f6a1b2c3d4' },
      variants: [
        gh('new-hire-sre', '203.0.113.97', 'PL', 'JetBrains-IDE/2023.3 git4idea'),
        gh('tomas-berg', '203.0.113.59', 'DE', 'GitKraken/9.10.0'),
      ],
      history: [agentHistory('git/2.32.0'), agentHistory('git/2.31.1')],
    },
  },
};

export const THIN_PACK: PackScenario[] = [
  OKTA_PASSWORD_RESET,
  OKTA_SESSIONS,
  AWS_ASSUME_ROLE_POLICY,
  GH_PR_CLOSE,
  GH_FORCE_PUSH,
  AWS_STS_ENUMERATION,
  GH_NEW_IP,
  GH_BRANCH_PROTECTION_UA,
  GH_TOKEN_UA,
].flatMap(thinScenariosOf);
