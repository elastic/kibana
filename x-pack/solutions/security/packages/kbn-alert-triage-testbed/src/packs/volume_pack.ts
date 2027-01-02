/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Fields, PackScenario } from '../pack';
import { BOTO, CLI } from './cloud_pack';
import { GH_NEW_IP, gh, ipHistory, pin, thinScenariosOf, withAccess } from './thin_pack';
import type { ThinProfile, ThinSpec } from './thin_pack';
import {
  EC2_MULTI_REGION,
  EC2_MULTI_REGION_ROUTINE,
  S3_BUCKET_POSTURE,
  S3_BUCKET_POSTURE_ROUTINE,
} from './volume_aws_rules';
import {
  OKTA_GEOLOCATIONS,
  OKTA_GEOLOCATIONS_ROUTINE,
  OKTA_SSO_UNKNOWN_DEVICE,
  OKTA_SSO_UNKNOWN_DEVICE_ROUTINE,
} from './volume_okta_rules';

export interface ThinRoutineStory extends ThinProfile {
  name: string;
  source: string;
}

export const thinRoutineScenariosOf = (
  spec: ThinSpec,
  stories: ThinRoutineStory[]
): PackScenario[] =>
  stories.map((story): PackScenario => ({
    id: `${spec.slug}-routine-${story.name}`,
    rule: spec.rule,
    builder: spec.builder,
    truth: 'benign',
    provenance: 'llm-drafted',
    variantKind: 'routine_template',
    twinClass: 'routine',
    fields: { ...spec.base, ...story.fields },
    changedIndicators: [],
    hour: story.hour,
    variants: story.variants,
    ...(story.burst ? { burst: story.burst } : {}),
    ...(story.history ? { history: story.history } : {}),
    ...(spec.attributeBy ? { attributeBy: spec.attributeBy } : {}),
    ...(spec.limits ? { burstLimits: spec.limits } : {}),
    ...(spec.repeatFields ? { repeatFields: spec.repeatFields } : {}),
    optional: true,
  }));

const ACCOUNT = '123456789012';
const TERRAFORM =
  'APN/1.0 HashiCorp/1.0 Terraform/1.7.4 (+https://www.terraform.io) terraform-provider-aws/5.38.0';
const GO_SDK = 'aws-sdk-go-v2/1.25.0 os/linux lang/go#1.22.0 md/GOOS#linux md/GOARCH#amd64';
const CLOUD_ASN = 'Amazon.com, Inc.';
const CORP_ASN = 'Example Corporate Networks';

type Call = [provider: string, action: string];

const keyUse = (
  user: string,
  key: string,
  ip: string,
  country: string,
  organization: string,
  agent: string,
  [provider, action]: Call
): Fields => ({
  'user.name': user,
  'aws.cloudtrail.user_identity.type': 'IAMUser',
  'aws.cloudtrail.user_identity.arn': `arn:aws:iam::${ACCOUNT}:user/${user}`,
  'aws.cloudtrail.user_identity.access_key_id': key,
  'source.ip': ip,
  'source.geo.country_iso_code': country,
  'source.as.organization.name': organization,
  'user_agent.original': agent,
  'event.provider': `${provider}.amazonaws.com`,
  'event.action': action,
});

const earlierAddress = (ip: string): Fields => ({ 'source.ip': ip });

const KEYS = {
  ci: 'AKIAEXAMPLECI0DEPLOY',
  backup: 'AKIAEXAMPLEBACKUP001',
  monitoring: 'AKIAEXAMPLEMONITOR01',
  etl: 'AKIAEXAMPLEETLWORK01',
  release: 'AKIAEXAMPLERELEASE01',
  keller: 'AKIAEXAMPLEDKELLER01',
  osei: 'AKIAEXAMPLEAOSEI0001',
  novak: 'AKIAEXAMPLEMNOVAK001',
  reporting: 'AKIAEXAMPLEREPORT001',
  audit: 'AKIAEXAMPLEAUDIT0001',
};

const AWS_KEY_NEW_IP: ThinSpec = {
  slug: 'aws-access-key-new-source-ip',
  rule: pin('9f8e3c5e-f72e-4e91-93f6-e98a4fae3e4f', 3, 'aws', 'new_terms'),
  builder: 'aws',
  base: {},
  repeatFields: { 'source.ip': '10.80.{slot}.{n}' },
  profiles: {
    attack: {
      hour: 3,
      fields: {},
      variants: [
        keyUse('svc-ci-deploy', KEYS.ci, '198.51.100.90', 'RO', 'Example Hosting Ltd', BOTO, [
          'iam',
          'ListUsers',
        ]),
        keyUse('svc-backup', KEYS.backup, '198.51.100.91', 'MD', 'Example Hosting Ltd', BOTO, [
          'iam',
          'CreateAccessKey',
        ]),
      ],
      history: [earlierAddress('192.0.2.201'), earlierAddress('192.0.2.202')],
    },
    stealth: {
      hour: 22,
      fields: {},
      variants: [
        keyUse('svc-reporting', KEYS.reporting, '203.0.113.160', 'US', 'Example Home ISP', CLI, [
          's3',
          'ListBuckets',
        ]),
        keyUse('a.osei', KEYS.osei, '203.0.113.161', 'US', 'Example Home ISP', CLI, [
          'sts',
          'GetCallerIdentity',
        ]),
      ],
      history: [earlierAddress('192.0.2.203'), earlierAddress('192.0.2.204')],
    },
    lookalike: {
      hour: 13,
      fields: {},
      variants: [
        keyUse('svc-audit', KEYS.audit, '192.0.2.210', 'US', CORP_ASN, BOTO, ['iam', 'ListUsers']),
        keyUse('svc-release', KEYS.release, '192.0.2.211', 'US', CORP_ASN, BOTO, [
          'iam',
          'ListAccessKeys',
        ]),
      ],
      history: [earlierAddress('192.0.2.205'), earlierAddress('192.0.2.206')],
    },
    routine_admin: {
      hour: 10,
      fields: {},
      variants: [
        keyUse('d.keller', KEYS.keller, '192.0.2.212', 'US', CORP_ASN, CLI, [
          'ec2',
          'DescribeInstances',
        ]),
        keyUse('m.novak', KEYS.novak, '192.0.2.213', 'US', CORP_ASN, CLI, ['s3', 'ListBuckets']),
      ],
      history: [earlierAddress('192.0.2.207'), earlierAddress('192.0.2.208')],
    },
    benign_but_alarming: {
      hour: 6,
      fields: {},
      variants: [
        keyUse('d.keller', KEYS.keller, '203.0.113.170', 'DE', 'Example Hotel Networks', CLI, [
          's3',
          'ListBuckets',
        ]),
        keyUse('m.novak', KEYS.novak, '203.0.113.171', 'PT', 'Example Mobile Carrier', CLI, [
          'sts',
          'GetCallerIdentity',
        ]),
      ],
      history: [earlierAddress('192.0.2.207'), earlierAddress('192.0.2.208')],
    },
  },
};

const sixOf = (make: (at: number) => Fields): Fields[] =>
  Array.from({ length: 6 }, (_unused, at) => make(at));

const FP_NEW_BUILD_HOST = 'documented false positive: automation from new build hosts';
const FP_VPN_EGRESS = 'documented false positive: users rotating through VPN egress addresses';

const AWS_KEY_ROUTINE: ThinRoutineStory[] = [
  {
    name: 'ci_runner_new_host',
    source: FP_NEW_BUILD_HOST,
    hour: 11,
    fields: {},
    variants: sixOf((at) =>
      keyUse(
        'svc-ci-deploy',
        KEYS.ci,
        `10.40.${at + 1}.17`,
        'US',
        CLOUD_ASN,
        TERRAFORM,
        [
          ['ec2', 'DescribeInstances'],
          ['sts', 'GetCallerIdentity'],
          ['s3', 'GetBucketLocation'],
        ][at % 3] as Call
      )
    ),
    history: sixOf(() => earlierAddress('10.40.0.17')),
  },
  {
    name: 'vpn_egress_rotation',
    source: FP_VPN_EGRESS,
    hour: 9,
    fields: {},
    variants: sixOf((at) =>
      keyUse(
        ['d.keller', 'a.osei', 'm.novak'][at % 3],
        [KEYS.keller, KEYS.osei, KEYS.novak][at % 3],
        `192.0.2.${220 + at}`,
        'US',
        CORP_ASN,
        CLI,
        [
          ['s3', 'ListBuckets'],
          ['ec2', 'DescribeInstances'],
        ][at % 2] as Call
      )
    ),
    history: sixOf((at) => earlierAddress(`192.0.2.${214 + (at % 3)}`)),
  },
  {
    name: 'backup_job_new_node',
    source: FP_NEW_BUILD_HOST,
    hour: 2,
    fields: {},
    variants: sixOf((at) =>
      keyUse(
        'svc-backup',
        KEYS.backup,
        `10.41.${at + 1}.8`,
        'US',
        CLOUD_ASN,
        BOTO,
        [
          ['s3', 'PutObject'],
          ['s3', 'ListObjectsV2'],
        ][at % 2] as Call
      )
    ),
    history: sixOf(() => earlierAddress('10.41.0.8')),
  },
  {
    name: 'monitoring_collector_new_node',
    source: FP_NEW_BUILD_HOST,
    hour: 15,
    fields: {},
    variants: sixOf((at) =>
      keyUse(
        'svc-monitoring',
        KEYS.monitoring,
        `10.42.${at + 1}.23`,
        'US',
        CLOUD_ASN,
        GO_SDK,
        [
          ['monitoring', 'GetMetricData'],
          ['ec2', 'DescribeInstances'],
        ][at % 2] as Call
      )
    ),
    history: sixOf(() => earlierAddress('10.42.0.23')),
  },
  {
    name: 'etl_worker_new_node',
    source: FP_NEW_BUILD_HOST,
    hour: 4,
    fields: {},
    variants: sixOf((at) =>
      keyUse(
        'svc-etl',
        KEYS.etl,
        `10.43.${at + 1}.31`,
        'US',
        CLOUD_ASN,
        BOTO,
        [
          ['athena', 'StartQueryExecution'],
          ['glue', 'GetTable'],
          ['s3', 'GetObject'],
        ][at % 3] as Call
      )
    ),
    history: sixOf(() => earlierAddress('10.43.0.31')),
  },
];

const GIT_VERSIONS = ['git/2.39.2', 'git/2.42.0', 'git/2.43.0', 'git/2.44.0', 'git/2.45.1'];
const GH_CLI = 'GitHub CLI 2.42.1';
const RULE_DESCRIPTION = 'rule description: a new address for a known GitHub user';

const ghStory = (
  name: string,
  hour: number,
  users: string[],
  addressOf: (at: number) => string,
  agents: string[],
  repos: string[]
): ThinRoutineStory => ({
  name,
  source: RULE_DESCRIPTION,
  hour,
  fields: {},
  variants: sixOf((at) => ({
    ...withAccess(gh(users[at % users.length], addressOf(at), 'US', agents[at % agents.length])),
    'github.repo': `corp-example/${repos[at % repos.length]}`,
  })),
  history: sixOf((at) => ipHistory(`192.0.2.${150 + (at % users.length)}`)),
});

const GH_NEW_IP_ROUTINE: ThinRoutineStory[] = [
  ghStory(
    'home_dynamic_address',
    8,
    ['a-chen', 'b-ortiz', 'c-nakamura', 'd-okafor', 'e-lindgren', 'f-moreau'],
    (at) => `203.0.113.${180 + at}`,
    GIT_VERSIONS,
    ['web-frontend', 'docs-site', 'internal-tools']
  ),
  ghStory(
    'vpn_egress_rotation',
    10,
    ['a-chen', 'g-ibrahim', 'h-kowalski'],
    (at) => `192.0.2.${160 + at}`,
    GIT_VERSIONS,
    ['payments-core', 'web-frontend']
  ),
  ghStory(
    'hosted_runner_checkout',
    1,
    ['ci-bot'],
    (at) => `10.60.${at + 1}.4`,
    ['git/2.43.2 (github-actions-checkout)'],
    ['web-frontend', 'payments-core', 'internal-tools']
  ),
  ghStory(
    'cloud_dev_environment',
    14,
    ['b-ortiz', 'c-nakamura', 'i-petrov'],
    (at) => `10.61.${at + 1}.9`,
    GIT_VERSIONS,
    ['internal-tools', 'docs-site']
  ),
  ghStory(
    'mobile_tether',
    17,
    ['d-okafor', 'e-lindgren', 'f-moreau'],
    (at) => `203.0.113.${190 + at}`,
    [GH_CLI],
    ['docs-site', 'web-frontend']
  ),
];

export const VOLUME_ROUTINE_STORIES: ReadonlyArray<[ThinSpec, ThinRoutineStory[]]> = [
  [AWS_KEY_NEW_IP, AWS_KEY_ROUTINE],
  [GH_NEW_IP, GH_NEW_IP_ROUTINE],
  [EC2_MULTI_REGION, EC2_MULTI_REGION_ROUTINE],
  [S3_BUCKET_POSTURE, S3_BUCKET_POSTURE_ROUTINE],
  [OKTA_GEOLOCATIONS, OKTA_GEOLOCATIONS_ROUTINE],
  [OKTA_SSO_UNKNOWN_DEVICE, OKTA_SSO_UNKNOWN_DEVICE_ROUTINE],
];

export const VOLUME_PACK: PackScenario[] = [
  ...[
    AWS_KEY_NEW_IP,
    EC2_MULTI_REGION,
    S3_BUCKET_POSTURE,
    OKTA_GEOLOCATIONS,
    OKTA_SSO_UNKNOWN_DEVICE,
  ].flatMap(thinScenariosOf),
  ...VOLUME_ROUTINE_STORIES.flatMap(([spec, stories]) => thinRoutineScenariosOf(spec, stories)),
];
