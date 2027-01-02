/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { sha256 } from '../canonical';
import type { Fields, PackScenario, PoolBuilder, RulePin } from '../pack';
import type { VariantKind } from '../schema';

export type ProfileName =
  | 'attack'
  | 'stealth'
  | 'lookalike'
  | 'routine_admin'
  | 'benign_but_alarming';

interface Profile {
  hour: number;
  fields: Fields;
  variants: Fields[];
}

type PoolProfileName = ProfileName | 'documented_fp';

type ProfileSet = Record<PoolProfileName, Profile>;

const AWS_ROLE = (name: string) => `arn:aws:iam::123456789012:role/${name}`;
const AWS_USER = (name: string) => `arn:aws:iam::123456789012:user/${name}`;
export const BOTO =
  'Boto3/1.34.40 md/Botocore#1.34.40 ua/2.0 os/linux#5.15.0 md/arch#x86_64 lang/python#3.11.4';
export const CLI = 'aws-cli/2.15.17 Python/3.11.6 Linux/5.15.0 exe/x86_64.ubuntu.22 prompt/off';

type PlaceName = 'corp' | 'home' | 'unusual_a' | 'unusual_b';

export const COUNTRY_NAMES: Record<string, string> = {
  US: 'United States',
  DE: 'Germany',
  RO: 'Romania',
  MD: 'Moldova',
  BR: 'Brazil',
  PT: 'Portugal',
  PL: 'Poland',
  UA: 'Ukraine',
};

export const countryNameOf = (code: string): string => COUNTRY_NAMES[code] ?? code;

interface Place {
  ip: string;
  country: string;
  city: string;
  proxy: boolean;
}

const PLACES: Record<PlaceName, Place> = {
  corp: { ip: '192.0.2.40', country: 'US', city: 'Austin', proxy: false },
  home: { ip: '198.51.100.77', country: 'US', city: 'Columbus', proxy: false },
  unusual_a: { ip: '203.0.113.58', country: 'RO', city: 'Bucharest', proxy: true },
  unusual_b: { ip: '198.51.100.222', country: 'DE', city: 'Frankfurt', proxy: false },
};

const PLACE_PATTERN: Record<PoolProfileName, PlaceName[]> = {
  attack: ['unusual_a', 'unusual_b', 'corp', 'unusual_a'],
  stealth: ['corp', 'unusual_a', 'home', 'corp'],
  lookalike: ['corp', 'home', 'corp', 'unusual_b'],
  routine_admin: ['corp', 'corp', 'home', 'corp'],
  benign_but_alarming: ['unusual_b', 'unusual_a', 'unusual_b', 'home'],
  documented_fp: ['corp', 'home', 'corp', 'unusual_b'],
};

type Tooling = 'script' | 'cli' | 'console' | 'sdk';

const TOOLING_PATTERN: Record<PoolProfileName, Tooling[]> = {
  attack: [
    'script',
    'script',
    'script',
    'script',
    'script',
    'script',
    'script',
    'cli',
    'console',
    'sdk',
  ],
  stealth: ['cli', 'cli', 'cli', 'cli', 'cli', 'console', 'console', 'console', 'script', 'sdk'],
  lookalike: ['cli', 'cli', 'cli', 'cli', 'cli', 'console', 'console', 'console', 'sdk', 'script'],
  routine_admin: [
    'console',
    'console',
    'console',
    'console',
    'console',
    'console',
    'sdk',
    'sdk',
    'cli',
    'script',
  ],
  benign_but_alarming: [
    'sdk',
    'sdk',
    'sdk',
    'cli',
    'cli',
    'cli',
    'console',
    'console',
    'script',
    'script',
  ],
  documented_fp: [
    'cli',
    'cli',
    'cli',
    'sdk',
    'sdk',
    'sdk',
    'console',
    'console',
    'script',
    'script',
  ],
};

const PRINCIPAL_OFFSET: Record<PoolProfileName, number> = {
  attack: 0,
  stealth: 1,
  lookalike: 2,
  routine_admin: 3,
  benign_but_alarming: 4,
  documented_fp: 5,
};

const ipAt = (ip: string, step: number): string => {
  const parts = ip.split('.');
  return [...parts.slice(0, 3), String(Number(parts[3]) + step)].join('.');
};

interface Builder {
  principals: Fields[];
  tooling: (kind: Tooling, who: number) => Fields;
  place: (place: Place, step: number) => Fields;
}

const awsPrincipal = (
  name: string,
  id: string,
  type: 'IAMUser' | 'AssumedRole',
  arn: string
): Fields => ({
  'user.name': name,
  'user.id': id,
  'aws.cloudtrail.user_identity.type': type,
  'aws.cloudtrail.user_identity.arn': arn,
});

const AWS_TOOLING: Record<Tooling, Fields> = {
  script: {
    'user_agent.original': BOTO,
    'aws.cloudtrail.user_identity.session_context.mfa_authenticated': 'false',
  },
  cli: {
    'user_agent.original': CLI,
    'aws.cloudtrail.user_identity.session_context.mfa_authenticated': 'false',
  },
  console: {
    'user_agent.original': 'console.amazonaws.com',
    'aws.cloudtrail.user_identity.session_context.mfa_authenticated': 'true',
  },
  sdk: {
    'user_agent.original': BOTO,
    'aws.cloudtrail.user_identity.session_context.mfa_authenticated': 'true',
  },
};

const AWS: Builder = {
  principals: [
    awsPrincipal(
      'svc-reporting-legacy',
      'AIDAEXAMPLEIAM001',
      'IAMUser',
      AWS_USER('svc-reporting-legacy')
    ),
    awsPrincipal('backup-admin', 'AIDAEXAMPLEIAM002', 'IAMUser', AWS_USER('backup-admin')),
    awsPrincipal('deploy-bot', 'AIDAEXAMPLEIAM003', 'IAMUser', AWS_USER('deploy-bot')),
    awsPrincipal('ci-deployer', 'AROAEXAMPLECI0001', 'AssumedRole', AWS_ROLE('ci-deployer')),
    awsPrincipal(
      'priya.nair@corp.example.cloud',
      'AROAEXAMPLESSO001',
      'AssumedRole',
      AWS_ROLE('AWSReservedSSO_SecurityAdmin_a1b2c3d4')
    ),
    awsPrincipal(
      'tomas.berg@corp.example.cloud',
      'AROAEXAMPLESSO002',
      'AssumedRole',
      AWS_ROLE('AWSReservedSSO_SecurityAdmin_a1b2c3d4')
    ),
  ],
  tooling: (kind) => AWS_TOOLING[kind],
  place: (place, step) => ({
    'source.ip': ipAt(place.ip, step),
    'source.geo.country_iso_code': place.country,
  }),
};

export const OKTA_CLIENT = (
  ip: string,
  country: string,
  city: string,
  proxy: boolean,
  agent: string
): Fields => ({
  'source.ip': ip,
  'okta.client.ip': ip,
  'client.geo.country_name': countryNameOf(country),
  'client.geo.city_name': city,
  'okta.security_context.is_proxy': proxy,
  'user_agent.original': agent,
});
export const CHROME =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

export const actor = (name: string, display: string): Fields => ({
  'user.name': name,
  'user.email': name,
  'user.full_name': display,
  'okta.actor.alternate_id': name,
  'okta.actor.display_name': display,
});

const SCRIPT_AGENTS = ['python-requests/2.31.0', 'curl/8.4.0'];

const OKTA: Builder = {
  principals: [
    actor('helpdesk.temp@corp.example.cloud', 'Helpdesk Temp'),
    actor('svc.onboarding@corp.example.cloud', 'Onboarding Service'),
    actor('it-admin@corp.example.cloud', 'Mike Torres'),
    actor('helpdesk@corp.example.cloud', 'IT Helpdesk'),
    actor('oncall-eng@corp.example.cloud', 'On-Call Engineer'),
    actor('sec-admin@corp.example.cloud', 'Dana Whitfield'),
  ],
  tooling: (kind, who) => ({
    'user_agent.original': {
      script: SCRIPT_AGENTS[who % SCRIPT_AGENTS.length],
      cli: 'okta-cli/2.1.0',
      console: CHROME,
      sdk: 'okta-sdk-python/2.9.0',
    }[kind],
  }),
  place: (place, step) => {
    const ip = ipAt(place.ip, step);
    return {
      'source.ip': ip,
      'okta.client.ip': ip,
      'client.geo.country_name': countryNameOf(place.country),
      'client.geo.city_name': place.city,
      'okta.security_context.is_proxy': place.proxy,
    };
  },
};

const githubPrincipal = (name: string): Fields => ({
  'github.actor': name,
  'github.actor_is_bot': false,
  'user.name': name,
  'user.email': `${name}@corp.example.cloud`,
});

const GITHUB_TOOLING: Record<Tooling, [string, string]> = {
  script: ['personal access token (classic)', ''],
  cli: ['OAuth access token', 'GitHub CLI 2.40.1'],
  console: ['OAuth access token', CHROME],
  sdk: ['personal access token (fine-grained)', 'git/2.43.0'],
};

const GITHUB: Builder = {
  principals: [
    'dev-contractor-42',
    'platform-admin',
    'release-engineer',
    'new-hire-sre',
    'infra-oncall',
    'ci-automation',
  ].map(githubPrincipal),
  tooling: (kind, who) => {
    const [access, agent] = GITHUB_TOOLING[kind];
    return {
      'github.programmatic_access_type': access,
      'user_agent.original': agent || SCRIPT_AGENTS[who % SCRIPT_AGENTS.length],
    };
  },
  place: (place, step) => {
    const ip = ipAt(place.ip, step);
    return {
      'source.ip': ip,
      'github.actor_location.ip': ip,
      'github.actor_location.country_name': countryNameOf(place.country),
    };
  },
};

const K8S_SA_GROUPS = ['system:serviceaccounts', 'system:authenticated'];

const k8sPrincipal = (user: string, groups: string[]): Fields => ({
  'user.name': user,
  'kubernetes.audit.user.groups': groups,
});

const K8S_SCRIPT_AGENTS = [...SCRIPT_AGENTS, 'Mozilla/5.0 (X11; Linux x86_64; kali-amd64)'];

const K8S: Builder = {
  principals: [
    k8sPrincipal('system:serviceaccount:default:batch-worker', K8S_SA_GROUPS),
    k8sPrincipal('system:serviceaccount:default:web-frontend', K8S_SA_GROUPS),
    k8sPrincipal('system:serviceaccount:production:ci-runner', K8S_SA_GROUPS),
    k8sPrincipal('sre-oncall@corp.example.cloud', ['sre', 'system:authenticated']),
    k8sPrincipal('pentest-svc@corp.example.cloud', ['security-testing', 'system:authenticated']),
    k8sPrincipal('system:serviceaccount:default:report-runner', K8S_SA_GROUPS),
  ],
  tooling: (kind, who) => ({
    'user_agent.original': {
      script: K8S_SCRIPT_AGENTS[who % K8S_SCRIPT_AGENTS.length],
      cli: 'kubectl/v1.29.0 (linux/amd64) kubernetes/3f7a360',
      console: 'Go-http-client/2.0',
      sdk: 'kubectl/v1.28.4 (darwin/arm64) kubernetes/bae2c62',
    }[kind],
  }),
  place: (place, step) => {
    const ip = ipAt(place.ip, step);
    return { 'source.ip': ip, 'kubernetes.audit.sourceIPs': [ip] };
  },
};

const BUILDERS: Record<PoolBuilder, Builder> = {
  aws: AWS,
  okta: OKTA,
  github: GITHUB,
  k8s: K8S,
};

const PROFILE_HOURS: Record<PoolProfileName, number> = {
  attack: 3,
  stealth: 22,
  lookalike: 12,
  routine_admin: 11,
  benign_but_alarming: 5,
  documented_fp: 14,
};

const hashOf = (slug: string, part: string): number =>
  parseInt(sha256(`${slug}:${part}`).slice(0, 8), 16);

export const profilesOf = (builder: PoolBuilder, slug: string): ProfileSet => {
  const { principals, tooling, place } = BUILDERS[builder];
  const profileOf = (name: PoolProfileName): Profile => {
    const who = (hashOf(slug, 'who') + PRINCIPAL_OFFSET[name]) % principals.length;
    const toolings = TOOLING_PATTERN[name];
    const places = PLACE_PATTERN[name];
    const where = PLACES[places[hashOf(slug, 'place') % places.length]];
    const placeAt = (step: number): Fields => place(where, step);
    return {
      hour: PROFILE_HOURS[name],
      fields: {
        ...principals[who],
        ...tooling(toolings[hashOf(slug, 'tooling') % toolings.length], who),
        ...placeAt(0),
      },
      variants: [{}, placeAt(1)],
    };
  };
  return {
    attack: profileOf('attack'),
    stealth: profileOf('stealth'),
    lookalike: profileOf('lookalike'),
    routine_admin: profileOf('routine_admin'),
    benign_but_alarming: profileOf('benign_but_alarming'),
    documented_fp: profileOf('documented_fp'),
  };
};

export interface RuleSpec {
  slug: string;
  rule: RulePin;
  builder: PoolBuilder;
  fields: Fields;
  profileFields?: Partial<Record<PoolProfileName, Fields>>;
  documentedFalsePositive?: { fields: Fields; groundedInText: boolean };
  allProfileFields?: Fields;
  optional?: boolean;
  fixedKeys?: string[];
}

const profileFieldsOf = (spec: RuleSpec, name: PoolProfileName): Fields => ({
  ...spec.fields,
  ...profilesOf(spec.builder, spec.slug)[name].fields,
  ...spec.allProfileFields,
  ...spec.profileFields?.[name],
});

const variantsOf = (spec: RuleSpec, name: PoolProfileName): Fields[] =>
  profilesOf(spec.builder, spec.slug)[name].variants.map((variant) => ({
    ...variant,
    ...spec.allProfileFields,
  }));

const sameValue = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

export const changedAcross = (baseViews: Fields[], editedViews: Fields[]): string[] => {
  const keys = new Set([...baseViews, ...editedViews].flatMap((view) => Object.keys(view)));
  return [...keys]
    .filter((key) =>
      baseViews.every((base) => editedViews.every((edited) => !sameValue(base[key], edited[key])))
    )
    .sort();
};

const viewsOf = (spec: RuleSpec, name: PoolProfileName): Fields[] =>
  variantsOf(spec, name).map((variant) => ({ ...profileFieldsOf(spec, name), ...variant }));

export const TWINS: Array<[ProfileName, VariantKind]> = [
  ['lookalike', 'lookalike'],
  ['routine_admin', 'routine_admin'],
  ['benign_but_alarming', 'benign_but_alarming'],
];

export const scenariosOf = (spec: RuleSpec): PackScenario[] => {
  const attackId = `${spec.slug}-attack`;
  const attackFields = profileFieldsOf(spec, 'attack');
  const attack: PackScenario = {
    id: attackId,
    rule: spec.rule,
    builder: spec.builder,
    truth: 'attack',
    provenance: 'llm-drafted',
    variantKind: 'base',
    fields: attackFields,
    changedIndicators: [],
    hour: profilesOf(spec.builder, spec.slug).attack.hour,
    variants: variantsOf(spec, 'attack'),
    ...(spec.optional ? { optional: true } : {}),
    ...(spec.fixedKeys ? { fixedKeys: spec.fixedKeys } : {}),
  };
  const stealthId = `${spec.slug}-attack-stealth`;
  const stealth: PackScenario = {
    ...attack,
    id: stealthId,
    fields: profileFieldsOf(spec, 'stealth'),
    hour: profilesOf(spec.builder, spec.slug).stealth.hour,
    variants: variantsOf(spec, 'stealth'),
  };
  const twins = TWINS.map(([name, kind]): PackScenario => {
    const fields = profileFieldsOf(spec, name);
    return {
      ...attack,
      id: `${spec.slug}-twin-${kind}`,
      truth: 'benign',
      variantKind: kind,
      twinClass: 'hard',
      baseScenarioId: attackId,
      fields,
      changedIndicators: changedAcross(viewsOf(spec, 'attack'), viewsOf(spec, name)),
      hour: profilesOf(spec.builder, spec.slug)[name].hour,
      variants: variantsOf(spec, name),
    };
  });
  const documented: PackScenario[] = spec.documentedFalsePositive
    ? [
        {
          ...attack,
          id: `${spec.slug}-twin-documented_false_positive`,
          truth: 'benign',
          variantKind: 'documented_false_positive',
          twinClass: 'hard',
          derivedFromContext: spec.documentedFalsePositive.groundedInText,
          baseScenarioId: attackId,
          fields: {
            ...profileFieldsOf(spec, 'documented_fp'),
            ...spec.documentedFalsePositive.fields,
          },
          changedIndicators: changedAcross(viewsOf(spec, 'attack'), [
            { ...viewsOf(spec, 'documented_fp')[0], ...spec.documentedFalsePositive.fields },
            { ...viewsOf(spec, 'documented_fp')[1], ...spec.documentedFalsePositive.fields },
          ]),
          hour: profilesOf(spec.builder, spec.slug).documented_fp.hour,
          variants: variantsOf(spec, 'documented_fp'),
        },
      ]
    : [];
  return [attack, stealth, ...twins, ...documented];
};

const aws = (ruleId: string, version: number): RulePin => ({
  ruleId,
  version,
  kind: 'aws',
  type: 'query',
});
const okta = (ruleId: string, version: number): RulePin => ({
  ruleId,
  version,
  kind: 'okta',
  type: 'query',
});
const k8s = (ruleId: string, version: number): RulePin => ({
  ruleId,
  version,
  kind: 'kubernetes',
  type: 'query',
});

const oktaFields = (action: string): Fields => ({
  'event.action': action,
  'okta.event_type': action,
});

const RULES: RuleSpec[] = [
  {
    slug: 'aws-cloudtrail-stop-logging',
    rule: aws('1aa8fa52-44a7-4dae-b058-f3333b91c8d7', 220),
    builder: 'aws',
    fields: {
      'event.provider': 'cloudtrail.amazonaws.com',
      'event.action': 'StopLogging',
      'aws.cloudtrail.request_parameters': '{name=corp-audit-trail}',
    },
    documentedFalsePositive: { fields: {}, groundedInText: true },
  },
  {
    slug: 'aws-guardduty-delete-destination',
    rule: aws('29901591-a2c9-4ac3-b1c9-36fd1df0f4c1', 5),
    builder: 'aws',
    fields: {
      'event.provider': 'guardduty.amazonaws.com',
      'event.action': 'DeletePublishingDestination',
      'aws.cloudtrail.request_parameters':
        '{detectorId=12abc34d567e8fa901bc2d34e56789f0, destinationId=b8a1c2d3e4f5}',
    },
    documentedFalsePositive: {
      fields: {
        'aws.cloudtrail.request_parameters':
          '{detectorId=12abc34d567e8fa901bc2d34e56789f0, destinationId=legacy-siem-export}',
      },
      groundedInText: true,
    },
  },
  {
    slug: 'aws-rds-snapshot-export',
    rule: aws('119c8877-8613-416d-a98a-96b6664ee73a', 215),
    builder: 'aws',
    fields: {
      'event.provider': 'rds.amazonaws.com',
      'event.action': 'StartExportTask',
      'aws.cloudtrail.request_parameters':
        '{exportTaskIdentifier=export-prod-db, s3BucketName=corp-db-exports}',
    },
    documentedFalsePositive: {
      fields: {
        'aws.cloudtrail.request_parameters':
          '{exportTaskIdentifier=export-analytics-nightly, s3BucketName=corp-data-eng-exports}',
      },
      groundedInText: true,
    },
  },
  {
    slug: 'aws-lambda-function-code-update',
    rule: aws('1251b98a-ff45-11ee-89a1-f661ea17fbce', 6),
    builder: 'aws',
    fields: {
      'event.provider': 'lambda.amazonaws.com',
      'event.action': 'UpdateFunctionCode20150331v2',
      'aws.cloudtrail.request_parameters': '{functionName=payments-webhook}',
    },
    documentedFalsePositive: { fields: {}, groundedInText: false },
  },
  {
    slug: 'okta-api-token-create',
    rule: okta('96b9f4ea-0e8c-435b-8d53-2096e75fcac5', 415),
    builder: 'okta',
    fields: oktaFields('system.api_token.create'),
  },
  {
    slug: 'okta-mfa-reset-all',
    rule: okta('729aa18d-06a6-41c7-b175-b65b739b1181', 417),
    builder: 'okta',
    fields: {
      ...oktaFields('user.mfa.factor.reset_all'),
      'user.target.name': 'cfo@corp.example.cloud',
      'user.target.full_name': 'Sarah Chen',
    },
    documentedFalsePositive: { fields: {}, groundedInText: false },
  },
  {
    slug: 'okta-admin-privilege-group',
    rule: okta('b8075894-0b62-46e5-977c-31275da34419', 416),
    builder: 'okta',
    fields: { ...oktaFields('group.privilege.grant'), 'group.name': 'AWS-Production-Admins' },
    documentedFalsePositive: { fields: {}, groundedInText: true },
  },
  {
    slug: 'okta-policy-rule-update',
    rule: okta('000047bb-b27a-47ec-8b62-ef1a5d2c9e19', 418),
    builder: 'okta',
    fields: {
      ...oktaFields('policy.rule.update'),
      'okta.target.display_name': 'Default MFA Enrollment Rule',
    },
    documentedFalsePositive: { fields: {}, groundedInText: false },
  },
  {
    slug: 'github-repo-created',
    rule: {
      ruleId: '6cea88e4-6ce2-4238-9981-a54c140d6336',
      version: 211,
      kind: 'github',
      type: 'query',
    },
    builder: 'github',
    fields: {
      'event.action': 'repo.create',
      'github.action': 'repo.create',
      'github.repo': 'corp-example/data-export',
      message: 'Repository created',
    },
    profileFields: {
      attack: { 'github.repo': 'corp-example/data-export', 'github.repository_public': true },
      stealth: { 'github.repo': 'corp-example/infra-notes', 'github.repository_public': false },
      lookalike: {
        'github.repo': 'corp-example/release-tooling',
        'github.repository_public': false,
      },
      routine_admin: {
        'github.repo': 'corp-example/platform-docs',
        'github.repository_public': false,
      },
      benign_but_alarming: {
        'github.repo': 'corp-example/onboarding-sandbox',
        'github.repository_public': true,
      },
    },
    documentedFalsePositive: {
      fields: {
        'github.repo': 'corp-example/migration-staging',
        'github.repository_public': false,
      },
      groundedInText: true,
    },
  },
  {
    slug: 'k8s-secret-get-suspicious-agent',
    rule: k8s('a4c8e901-2b7f-4d6e-9a3c-8e1f0d5b6c2a', 3),
    builder: 'k8s',
    fields: {
      'event.action': 'get',
      'kubernetes.audit.verb': 'get',
      'kubernetes.audit.objectRef.resource': 'secrets',
      'kubernetes.audit.objectRef.namespace': 'production',
      'kubernetes.audit.objectRef.name': 'db-credentials',
      'kubernetes.audit.responseStatus.code': 200,
    },
    allProfileFields: { 'user_agent.original': 'curl/8.4.0' },
    documentedFalsePositive: { fields: {}, groundedInText: true },
  },
  {
    slug: 'k8s-ephemeral-container-added',
    rule: k8s('c62733ff-9373-4fdf-9733-3d992e148c93', 2),
    builder: 'k8s',
    fields: {
      'event.action': 'patch',
      'kubernetes.audit.verb': 'patch',
      'kubernetes.audit.objectRef.resource': 'pods',
      'kubernetes.audit.objectRef.subresource': 'ephemeralcontainers',
      'kubernetes.audit.objectRef.namespace': 'production',
      'kubernetes.audit.objectRef.name': 'payments-api-7d9f8b6c5-x2k4m',
      'kubernetes.audit.responseStatus.code': 200,
    },
    documentedFalsePositive: { fields: {}, groundedInText: true },
  },
  {
    slug: 'k8s-eks-aws-auth-modified',
    rule: k8s('5202697c-313b-4bf0-9029-73fe78cd4b6d', 2),
    builder: 'k8s',
    fields: {
      'event.action': 'patch',
      'kubernetes.audit.verb': 'patch',
      'kubernetes.audit.objectRef.resource': 'configmaps',
      'kubernetes.audit.objectRef.namespace': 'kube-system',
      'kubernetes.audit.objectRef.name': 'aws-auth',
      'kubernetes.audit.responseStatus.code': 200,
    },
  },
];

export const CLOUD_PACK: PackScenario[] = RULES.flatMap(scenariosOf);
