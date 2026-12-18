/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Fields } from '../pack';
import type { RuleSpec } from './cloud_pack';

type ProfileContent = NonNullable<RuleSpec['profileFields']>;

export interface GeneveProfileContent {
  profiles: ProfileContent;
  dropFromEvent: string[];
}

export const EC2_SECURITY_GROUP_RULE = '29052c19-ff3e-42fd-8363-7be14d7c5469';
export const OKTA_BEHAVIOR_RULE = '260486ee-7d98-11ee-9599-f661ea17fbcd';

const INGRESS = 'aws.cloudtrail.flattened.request_parameters';

const ingress = (groupId: string, port: number, cidr: string): Fields => ({
  [`${INGRESS}.groupId`]: groupId,
  [`${INGRESS}.ipPermissions.items.ipProtocol`]: 'tcp',
  [`${INGRESS}.ipPermissions.items.fromPort`]: port,
  [`${INGRESS}.ipPermissions.items.toPort`]: port,
  [`${INGRESS}.ipPermissions.items.ipRanges.items.cidrIp`]: cidr,
});

export const EKS_ACCESS_ENTRY_RULE = '90c0ce77-3fb4-484f-a8ad-4648e12b35b1';
export const WAF_DELETION_RULE = '5beaebc1-cc13-4bfc-9949-776f9e0dc318';

const EKS_PARAMETERS = 'aws.cloudtrail.request_parameters';

export const accessEntry = (cluster: string, principal: string, groups: string[]): Fields => ({
  [EKS_PARAMETERS]: `{clusterName=${cluster}, principalArn=${principal}, kubernetesGroups=[${groups.join(', ')}], type=STANDARD}`,
});

const WAF = 'aws.cloudtrail.flattened.request_parameters';

const wafTarget = (name: string, scope: string): Fields => ({
  [`${WAF}.name`]: name,
  [`${WAF}.scope`]: scope,
});

const OKTA_BEHAVIORS = 'okta.debug_context.debug_data.risk_behaviors';
const OKTA_REASONS = 'okta.debug_context.debug_data.risk_reasons';

const risk = (behaviors: string[], reasons: string[]): Fields => ({
  [OKTA_BEHAVIORS]: behaviors,
  [OKTA_REASONS]: reasons,
});

export const GENEVE_PROFILE_CONTENT: Record<string, GeneveProfileContent> = {
  [EC2_SECURITY_GROUP_RULE]: {
    dropFromEvent: ['user_agent.original'],
    profiles: {
      attack: ingress('sg-0a1b2c3d4e5f60718', 22, '0.0.0.0/0'),
      stealth: ingress('sg-0b2c3d4e5f6071829', 3306, '203.0.113.9/32'),
      lookalike: ingress('sg-0c3d4e5f607182930', 22, '192.0.2.40/32'),
      routine_admin: ingress('sg-0d4e5f6071829304a', 5432, '10.20.0.0/16'),
      benign_but_alarming: ingress('sg-0e5f6071829304a1b', 443, '0.0.0.0/0'),
    },
  },
  [OKTA_BEHAVIOR_RULE]: {
    dropFromEvent: [],
    profiles: {
      attack: risk(
        ['New Device', 'New IP', 'New Geo-Location', 'New Country'],
        ['Anomalous Location', 'Anomalous Device']
      ),
      stealth: risk(['New Device', 'New IP'], ['Anomalous IP']),
      lookalike: risk(['New Device'], ['Anomalous Device']),
      routine_admin: risk(['New IP'], ['Anomalous IP']),
      benign_but_alarming: risk(['New City', 'New Geo-Location'], ['Anomalous Location']),
    },
  },
  [EKS_ACCESS_ENTRY_RULE]: {
    dropFromEvent: ['aws.cloudtrail.user_identity.arn'],
    profiles: {
      attack: accessEntry('prod-payments', 'arn:aws:iam::210987654321:user/ext-support', [
        'system:masters',
      ]),
      stealth: accessEntry('prod-payments', 'arn:aws:iam::210987654321:role/audit-reader', [
        'viewers',
      ]),
      lookalike: accessEntry('prod-payments', 'arn:aws:iam::123456789012:role/platform-oncall', [
        'system:masters',
      ]),
      routine_admin: accessEntry(
        'staging-apps',
        'arn:aws:iam::123456789012:role/app-team-deployers',
        ['deployers']
      ),
      benign_but_alarming: accessEntry(
        'sandbox-lab',
        'arn:aws:iam::123456789012:role/AWSReservedSSO_PlatformAdmin_c9d0e1f2',
        ['system:masters']
      ),
    },
  },
  [WAF_DELETION_RULE]: {
    dropFromEvent: ['user_agent.original'],
    profiles: {
      attack: wafTarget('prod-edge-protection-rules', 'CLOUDFRONT'),
      stealth: wafTarget('prod-geo-block-rules', 'REGIONAL'),
      lookalike: wafTarget('prod-rate-limit-rules', 'REGIONAL'),
      routine_admin: wafTarget('ci-test-rules-4821', 'REGIONAL'),
      benign_but_alarming: wafTarget('decom-legacy-rules', 'CLOUDFRONT'),
    },
  },
};

export const contentKeysOf = (content: GeneveProfileContent): Set<string> =>
  new Set([
    ...content.dropFromEvent,
    ...Object.values(content.profiles).flatMap((fields) => Object.keys(fields ?? {})),
  ]);
