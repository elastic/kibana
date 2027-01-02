/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Fields, PackScenario } from '../pack';
import { BOTO, CHROME, CLI, OKTA_CLIENT, actor } from './cloud_pack';
import type { GeneveEvent } from './geneve_cloud_events';
import {
  accessEntry,
  contentKeysOf,
  EKS_ACCESS_ENTRY_RULE,
  EC2_SECURITY_GROUP_RULE,
  GENEVE_PROFILE_CONTENT,
  OKTA_BEHAVIOR_RULE,
} from './geneve_profile_content';

export interface RoutineStory {
  name: string;
  base: Fields;
  variants: Fields[];
}

const INGRESS = 'aws.cloudtrail.flattened.request_parameters';
const OKTA_BEHAVIORS = 'okta.debug_context.debug_data.risk_behaviors';
const OKTA_REASONS = 'okta.debug_context.debug_data.risk_reasons';

const GO_SDK =
  'aws-sdk-go-v2/1.25.0 os/linux lang/go#1.22.0 md/GOOS#linux md/GOARCH#amd64 api/ec2#1.150.0';

const hex = (seed: number): string => (0x1a2b3c4d5e6f + seed * 0x10203).toString(16).slice(0, 12);

const ingress = (seed: number, port: number, cidr: string): Fields => ({
  [`${INGRESS}.groupId`]: `sg-0${hex(seed)}`,
  [`${INGRESS}.ipPermissions.items.ipProtocol`]: 'tcp',
  [`${INGRESS}.ipPermissions.items.fromPort`]: port,
  [`${INGRESS}.ipPermissions.items.toPort`]: port,
  [`${INGRESS}.ipPermissions.items.ipRanges.items.cidrIp`]: cidr,
});

const identity = (
  type: 'AssumedRole' | 'IAMUser',
  arn: string,
  mfa: boolean,
  agent: string
): Fields => ({
  'aws.cloudtrail.user_identity.type': type,
  'aws.cloudtrail.user_identity.arn': arn,
  'aws.cloudtrail.user_identity.session_context.mfa_authenticated': String(mfa),
  'user_agent.original': agent,
  'source.geo.country_iso_code': 'US',
  'source.ip': '192.0.2.40',
});

const ROLE = (name: string): string => `arn:aws:iam::123456789012:role/${name}`;

const ec2Story = (
  name: string,
  base: Fields,
  seedOffset: number,
  cidrs: string[],
  ports: number[]
): RoutineStory => ({
  name,
  base,
  variants: cidrs.map((cidr, index) =>
    ingress(seedOffset + index, ports[index % ports.length], cidr)
  ),
});

const EC2_STORIES: RoutineStory[] = [
  ec2Story(
    'go_sdk_internal',
    {
      ...identity('AssumedRole', ROLE('ci-deployer'), false, GO_SDK),
      'user.id': 'AROAEXAMPLECI0001',
      'user.name': 'ci-deployer',
    },
    100,
    [
      '10.20.0.0/16',
      '10.21.0.0/16',
      '10.20.8.0/24',
      '10.22.4.0/24',
      '10.20.0.0/20',
      '10.23.0.0/16',
    ],
    [5432, 3306, 6379, 9200, 5432, 8443]
  ),
  ec2Story(
    'sso_console_office',
    {
      ...identity(
        'AssumedRole',
        ROLE('AWSReservedSSO_SecurityAdmin_a1b2c3d4'),
        true,
        'console.amazonaws.com'
      ),
      'user.id': 'AROAEXAMPLESSO001',
      'user.name': 'priya.nair@corp.example.cloud',
    },
    200,
    [
      '192.0.2.0/24',
      '192.0.2.0/24',
      '198.51.100.0/28',
      '192.0.2.0/25',
      '198.51.100.0/28',
      '192.0.2.0/24',
    ],
    [22, 443, 22, 3389, 443, 22]
  ),
  ec2Story(
    'pipeline_private_subnets',
    {
      ...identity('AssumedRole', ROLE('platform-pipeline'), false, CLI),
      'user.id': 'AROAEXAMPLEPL0001',
      'user.name': 'platform-pipeline',
    },
    300,
    [
      '172.16.0.0/16',
      '172.16.32.0/20',
      '172.17.0.0/16',
      '172.16.0.0/16',
      '172.18.0.0/20',
      '172.16.64.0/20',
    ],
    [443, 8080, 443, 9090, 8443, 443]
  ),
  ec2Story(
    'sdk_service_internal',
    {
      ...identity('AssumedRole', ROLE('app-provisioner'), true, BOTO),
      'user.id': 'AROAEXAMPLEAP0001',
      'user.name': 'app-provisioner',
    },
    400,
    [
      '10.30.0.0/16',
      '10.30.4.0/24',
      '10.31.0.0/16',
      '10.30.0.0/16',
      '10.32.8.0/24',
      '10.30.16.0/20',
    ],
    [5432, 5432, 3306, 1433, 6379, 5432]
  ),
  ec2Story(
    'cli_office_vpn',
    {
      ...identity('AssumedRole', ROLE('AWSReservedSSO_NetworkAdmin_e5f6a7b8'), true, CLI),
      'user.id': 'AROAEXAMPLESSO002',
      'user.name': 'tomas.berg@corp.example.cloud',
    },
    500,
    [
      '198.51.100.0/24',
      '192.0.2.0/24',
      '198.51.100.0/24',
      '192.0.2.0/25',
      '198.51.100.0/24',
      '192.0.2.0/24',
    ],
    [443, 22, 8443, 443, 22, 443]
  ),
];

const OKTA_CHROME_VERSIONS = [
  '120.0.0.0',
  '121.0.0.0',
  '122.0.0.0',
  '123.0.0.0',
  '124.0.0.0',
  '125.0.0.0',
];
const OKTA_FIREFOX =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:122.0) Gecko/20100101 Firefox/122.0';
const OKTA_CITIES = ['Austin', 'Dallas', 'Austin', 'Houston', 'Austin', 'San Antonio'];

const oktaStory = (
  name: string,
  principal: Fields,
  behaviors: string[],
  reasons: string[],
  agentOf: (index: number) => string,
  ipBase: string
): RoutineStory => ({
  name,
  base: { ...principal, [OKTA_BEHAVIORS]: behaviors, [OKTA_REASONS]: reasons },
  variants: OKTA_CITIES.map((city, index) =>
    OKTA_CLIENT(`${ipBase}.${40 + index}`, 'US', city, false, agentOf(index))
  ),
});

const chromeAgent = (index: number): string =>
  CHROME.replace('120.0.0.0', OKTA_CHROME_VERSIONS[index % OKTA_CHROME_VERSIONS.length]);

const OKTA_STORIES: RoutineStory[] = [
  oktaStory(
    'new_laptop',
    actor('priya.nair@corp.example.cloud', 'Priya Nair'),
    ['New Device'],
    ['Anomalous Device'],
    chromeAgent,
    '192.0.2'
  ),
  oktaStory(
    'office_network',
    actor('tomas.berg@corp.example.cloud', 'Tomas Berg'),
    ['New IP'],
    ['Anomalous IP'],
    chromeAgent,
    '192.0.2'
  ),
  oktaStory(
    'home_network',
    actor('amara.okafor@corp.example.cloud', 'Amara Okafor'),
    ['New IP'],
    ['Anomalous IP'],
    chromeAgent,
    '198.51.100'
  ),
  oktaStory(
    'browser_change',
    actor('lena.fischer@corp.example.cloud', 'Lena Fischer'),
    ['New Device'],
    ['Anomalous Device'],
    (index) => (index % 2 === 0 ? OKTA_FIREFOX : chromeAgent(index)),
    '192.0.2'
  ),
  oktaStory(
    'device_refresh',
    actor('marcus.lindqvist@corp.example.cloud', 'Marcus Lindqvist'),
    ['New Device', 'New IP'],
    ['Anomalous Device'],
    chromeAgent,
    '198.51.100'
  ),
];

const eksStory = (name: string, base: Fields, entries: Fields[]): RoutineStory => ({
  name,
  base,
  variants: entries,
});

const deployers = (cluster: string, team: string): Fields =>
  accessEntry(cluster, `arn:aws:iam::123456789012:role/${team}-deployers`, ['deployers']);

const EKS_STORIES: RoutineStory[] = [
  eksStory(
    'platform_pipeline',
    {
      ...identity('AssumedRole', ROLE('platform-pipeline'), false, CLI),
      'user.id': 'AROAEXAMPLEPL0001',
      'user.name': 'platform-pipeline',
    },
    [
      deployers('staging-apps', 'app-team'),
      deployers('staging-data', 'data-team'),
      deployers('dev-apps', 'app-team'),
      deployers('staging-apps', 'web-team'),
      deployers('dev-data', 'data-team'),
    ]
  ),
  eksStory(
    'sso_console',
    {
      ...identity(
        'AssumedRole',
        ROLE('AWSReservedSSO_PlatformAdmin_c9d0e1f2'),
        true,
        'console.amazonaws.com'
      ),
      'user.id': 'AROAEXAMPLESSO003',
      'user.name': 'sam.reyes@corp.example.cloud',
    },
    [
      accessEntry('dev-apps', 'arn:aws:iam::123456789012:role/app-team-developers', ['developers']),
      accessEntry('dev-data', 'arn:aws:iam::123456789012:role/data-team-developers', [
        'developers',
      ]),
      accessEntry('sandbox-lab', 'arn:aws:iam::123456789012:role/intern-sandbox', ['developers']),
      accessEntry('dev-apps', 'arn:aws:iam::123456789012:role/web-team-developers', ['developers']),
      accessEntry('staging-apps', 'arn:aws:iam::123456789012:role/qa-testers', ['viewers']),
    ]
  ),
];

export const ROUTINE_STORIES: Record<string, RoutineStory[]> = {
  [EC2_SECURITY_GROUP_RULE]: EC2_STORIES,
  [OKTA_BEHAVIOR_RULE]: OKTA_STORIES,
  [EKS_ACCESS_ENTRY_RULE]: EKS_STORIES,
};

export const routineScenariosOf = (event: GeneveEvent): PackScenario[] => {
  const stories = ROUTINE_STORIES[event.ruleId] ?? [];
  const content = GENEVE_PROFILE_CONTENT[event.ruleId];
  const replaced = content ? contentKeysOf(content) : new Set<string>();
  const eventFields = Object.fromEntries(
    Object.entries(event.fields).filter(([key]) => !replaced.has(key))
  );
  return stories.map((story): PackScenario => ({
    id: `geneve-${event.ruleId}-routine-${story.name}`,
    rule: { ruleId: event.ruleId, version: event.version, kind: event.kind, type: event.type },
    builder: event.builder,
    truth: 'benign',
    provenance: 'llm-drafted',
    variantKind: 'routine_template',
    twinClass: 'routine',
    fields: { ...eventFields, ...story.base },
    changedIndicators: [],
    hour: 11,
    variants: story.variants,
    optional: true,
    fixedKeys: Object.keys(event.fields),
  }));
};
