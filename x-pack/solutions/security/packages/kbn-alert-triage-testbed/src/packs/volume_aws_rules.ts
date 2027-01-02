/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Burst, Fields } from '../pack';
import { BOTO, CLI } from './cloud_pack';
import { pin } from './thin_pack';
import type { ThinSpec } from './thin_pack';
import type { ThinRoutineStory } from './volume_pack';

const ACCOUNT = '123456789012';
const TERRAFORM =
  'APN/1.0 HashiCorp/1.0 Terraform/1.7.4 (+https://www.terraform.io) terraform-provider-aws/5.38.0';
const GO_SDK = 'aws-sdk-go-v2/1.25.0 os/linux lang/go#1.22.0 md/GOOS#linux md/GOARCH#amd64';
const CLOUD_ASN = 'Amazon.com, Inc.';
const CORP_ASN = 'Example Corporate Networks';
const HOSTING_ASN = 'Example Hosting Ltd';
const HOME_ASN = 'Example Home ISP';
const VENDOR_ASN = 'Example Security Vendor';

const ARN = 'aws.cloudtrail.user_identity.arn';

const keyId = (prefix: 'AKIA' | 'ASIA', tag: string, at: number): string =>
  `${prefix}EXAMPLE${tag}${String(at).padStart(9 - tag.length, '0')}`;

const principal = (
  type: 'IAMUser' | 'AssumedRole',
  arn: string,
  key: string,
  ip: string,
  organization: string,
  agent: string
): Fields => ({
  'aws.cloudtrail.user_identity.type': type,
  [ARN]: arn,
  'aws.cloudtrail.user_identity.access_key_id': key,
  'source.ip': ip,
  'source.as.organization.name': organization,
  'user_agent.original': agent,
});

const user = (
  name: string,
  tag: string,
  at: number,
  ip: string,
  organization: string,
  agent: string
): Fields =>
  principal(
    'IAMUser',
    `arn:aws:iam::${ACCOUNT}:user/${name}`,
    keyId('AKIA', tag, at),
    ip,
    organization,
    agent
  );

const role = (
  name: string,
  session: string,
  tag: string,
  at: number,
  ip: string,
  organization: string,
  agent: string
): Fields =>
  principal(
    'AssumedRole',
    `arn:aws:sts::${ACCOUNT}:assumed-role/${name}/${session}`,
    keyId('ASIA', tag, at),
    ip,
    organization,
    agent
  );

const sixOf = (make: (at: number) => Fields): Fields[] =>
  Array.from({ length: 6 }, (_unused, at) => make(at));

const SSO_ROLE = 'AWSReservedSSO_PowerUserAccess_1a2b3c4d5e6f7a8b';
const ENGINEERS = ['d.keller', 'a.osei', 'm.novak', 'r.haddad', 's.lindqvist', 't.okonkwo'];

const REGIONS = [
  'us-east-1',
  'us-east-2',
  'us-west-1',
  'us-west-2',
  'ca-central-1',
  'sa-east-1',
  'eu-west-1',
  'eu-west-2',
  'eu-west-3',
  'eu-central-1',
  'eu-north-1',
  'ap-south-1',
  'ap-northeast-1',
  'ap-northeast-2',
  'ap-northeast-3',
  'ap-southeast-1',
  'ap-southeast-2',
];

const regionSweep = (regions: number, calls = regions): Burst => ({
  count: calls,
  spreadSeconds: 0,
  cycle: { 'cloud.region': REGIONS.slice(0, regions) },
});

const FP_MULTI_REGION_RESOURCE =
  'documented false positive: a resource that needs information about instances in multiple regions';
const FP_SCHEDULED_SCRIPT =
  'documented false positive: scheduled tasks or scripts that read instances in multiple regions';

export const EC2_MULTI_REGION: ThinSpec = {
  slug: 'aws-ec2-multi-region-describe-instances',
  rule: pin('393ef120-63d1-11ef-8e38-f661ea17fbce', 10, 'aws', 'esql', true),
  builder: 'aws',
  limits: { minCount: 10, maxSpreadSeconds: 0 },
  attributeBy: ARN,
  base: { 'event.provider': 'ec2.amazonaws.com', 'event.action': 'DescribeInstances' },
  alertKeys: {
    [ARN]: ARN,
    'aws.cloudtrail.user_identity.type': 'Esql.aws_cloudtrail_user_identity_type_values',
    'source.ip': 'Esql.source_ip_values',
    'source.as.organization.name': 'Esql.source_as_organization_name_values',
    'user_agent.original': 'Esql.user_agent_original_values',
  },
  countKey: 'Esql.event_count',
  profiles: {
    attack: {
      hour: 3,
      fields: {},
      burst: regionSweep(17),
      variants: [
        user('svc-legacy-export', 'LEGX', 1, '198.51.100.110', HOSTING_ASN, BOTO),
        user('j.marsh', 'JMAR', 1, '198.51.100.111', HOSTING_ASN, BOTO),
        user('svc-metrics-old', 'SMET', 1, '198.51.100.114', HOSTING_ASN, CLI),
      ],
    },
    stealth: {
      hour: 22,
      fields: {},
      burst: regionSweep(10),
      variants: [
        role('web-app-instance', 'i-0a1b2c3d4e5f60718', 'WEB', 1, '203.0.113.200', HOME_ASN, CLI),
        role('batch-worker', 'i-0f9e8d7c6b5a40312', 'BAT', 1, '203.0.113.201', HOME_ASN, CLI),
        role('ci-runner', 'i-0b2c3d4e5f6a71829', 'CIR', 1, '203.0.113.202', HOME_ASN, BOTO),
      ],
    },
    lookalike: {
      hour: 13,
      fields: {},
      burst: regionSweep(17),
      variants: [
        role('asset-discovery-trial', 'discovery-1', 'ADT', 1, '192.0.2.230', VENDOR_ASN, BOTO),
        role('asset-discovery-trial', 'discovery-2', 'ADT', 2, '192.0.2.231', VENDOR_ASN, BOTO),
      ],
    },
    routine_admin: {
      hour: 10,
      fields: {},
      burst: regionSweep(12),
      variants: [
        user('p.nair', 'PNAI', 1, '192.0.2.232', CORP_ASN, CLI),
        user('o.haddad', 'OHAD', 1, '192.0.2.233', CORP_ASN, CLI),
      ],
    },
    benign_but_alarming: {
      hour: 6,
      fields: {},
      burst: regionSweep(17),
      variants: [
        user('pentest-svc', 'PENT', 1, '198.51.100.112', HOSTING_ASN, BOTO),
        role('finops-trial-readonly', 'onboarding', 'FIN', 1, '198.51.100.113', HOSTING_ASN, BOTO),
      ],
    },
  },
};

export const EC2_MULTI_REGION_ROUTINE: ThinRoutineStory[] = [
  {
    name: 'inventory_scheduled_job',
    source: FP_SCHEDULED_SCRIPT,
    hour: 1,
    fields: {},
    burst: regionSweep(17),
    variants: sixOf((at) =>
      role(
        'inventory-collector',
        `inventory-run-${at + 1}`,
        'INV',
        at + 1,
        `10.50.${at + 1}.12`,
        CLOUD_ASN,
        BOTO
      )
    ),
  },
  {
    name: 'cost_report_job',
    source: FP_SCHEDULED_SCRIPT,
    hour: 5,
    fields: {},
    burst: regionSweep(17, 34),
    variants: sixOf((at) =>
      role(
        'finops-reporter',
        `cost-report-${at + 1}`,
        'COST',
        at + 1,
        `10.51.${at + 1}.20`,
        CLOUD_ASN,
        GO_SDK
      )
    ),
  },
  {
    name: 'posture_scan_scheduled',
    source: FP_MULTI_REGION_RESOURCE,
    hour: 14,
    fields: {},
    burst: regionSweep(17),
    variants: sixOf((at) =>
      role(
        'cspm-readonly',
        `posture-scan-${at + 1}`,
        'CSPM',
        at + 1,
        `192.0.2.${240 + at}`,
        VENDOR_ASN,
        BOTO
      )
    ),
  },
  {
    name: 'terraform_multi_region_plan',
    source: FP_MULTI_REGION_RESOURCE,
    hour: 11,
    fields: {},
    burst: regionSweep(10),
    variants: sixOf((at) =>
      role(
        'ci-terraform',
        `tf-plan-${at + 1}`,
        'TFP',
        at + 1,
        `10.52.${at + 1}.7`,
        CLOUD_ASN,
        TERRAFORM
      )
    ),
  },
  {
    name: 'engineer_region_loop',
    source: FP_SCHEDULED_SCRIPT,
    hour: 15,
    fields: {},
    burst: regionSweep(12),
    variants: sixOf((at) =>
      role(
        SSO_ROLE,
        `${ENGINEERS[at]}@corp.example.cloud`,
        'ENG',
        at + 1,
        `192.0.2.${246 + at}`,
        CORP_ASN,
        CLI
      )
    ),
  },
];

const BUCKET_USES = ['logs', 'backups', 'assets', 'data-lake', 'artifacts', 'reports', 'uploads'];
const BUCKET_STAGES = ['prod', 'staging', 'dev', 'shared', 'eu', 'archive'];
const BUCKETS = BUCKET_USES.flatMap((use) =>
  BUCKET_STAGES.map((stage) => `arn:aws:s3:::corp-example-${use}-${stage}`)
);

const POSTURE_ACTIONS = [
  'GetBucketAcl',
  'GetBucketPublicAccessBlock',
  'GetBucketPolicy',
  'GetBucketPolicyStatus',
  'GetBucketVersioning',
];

const bucketSweep = (buckets: number, actions: number): Burst => ({
  count: buckets * actions,
  spreadSeconds: 0,
  cycle: {
    'aws.cloudtrail.resources.arn': BUCKETS.slice(0, buckets),
    'event.action': POSTURE_ACTIONS.slice(0, actions),
  },
});

const FP_SCANNER = 'documented false positive: security scanners and CSPM products';
const FP_COMPLIANCE = 'documented false positive: compliance jobs';
const FP_INVENTORY = 'documented false positive: inventory automation';

export const S3_BUCKET_POSTURE: ThinSpec = {
  slug: 'aws-s3-rapid-bucket-posture-calls',
  rule: pin('a7577205-88a1-4a08-85d4-7b72a9a2e969', 104, 'aws', 'esql', true),
  builder: 'aws',
  limits: { minCount: 16, maxSpreadSeconds: 0 },
  attributeBy: ARN,
  base: { 'event.provider': 's3.amazonaws.com' },
  alertKeys: {
    [ARN]: ARN,
    'source.ip': 'source.ip',
    'aws.cloudtrail.user_identity.type': 'Esql.aws_cloudtrail_user_identity_type_values',
    'source.as.organization.name': 'Esql.source_as_organization_name_values',
    'user_agent.original': 'Esql.user_agent_original_values',
  },
  countKey: 'Esql.aws_cloudtrail_resources_arn_count_distinct',
  profiles: {
    attack: {
      hour: 3,
      fields: {},
      burst: bucketSweep(42, 5),
      variants: [
        user('svc-data-export', 'DEXP', 1, '198.51.100.120', HOSTING_ASN, BOTO),
        user('k.brandt', 'KBRA', 1, '198.51.100.121', HOSTING_ASN, BOTO),
        user('svc-archive-sync', 'SARC', 1, '198.51.100.124', HOSTING_ASN, CLI),
      ],
    },
    stealth: {
      hour: 22,
      fields: {},
      burst: bucketSweep(16, 2),
      variants: [
        role('etl-worker', 'i-0c4d5e6f7a8b90123', 'ETL', 1, '203.0.113.210', HOME_ASN, CLI),
        role('report-builder', 'i-0d5e6f7a8b9c01234', 'RPT', 1, '203.0.113.211', HOME_ASN, CLI),
        role('log-shipper', 'i-0e6f7a8b9c0d12345', 'LOG', 1, '203.0.113.212', HOME_ASN, BOTO),
      ],
    },
    lookalike: {
      hour: 13,
      fields: {},
      burst: bucketSweep(42, 5),
      variants: [
        role('security-assessment', 'assessment-1', 'ASM', 1, '192.0.2.234', VENDOR_ASN, BOTO),
        role('security-assessment', 'assessment-2', 'ASM', 2, '192.0.2.235', VENDOR_ASN, BOTO),
      ],
    },
    routine_admin: {
      hour: 10,
      fields: {},
      burst: bucketSweep(20, 3),
      variants: [
        user('p.nair', 'PNAI', 2, '192.0.2.236', CORP_ASN, CLI),
        user('o.haddad', 'OHAD', 2, '192.0.2.237', CORP_ASN, CLI),
      ],
    },
    benign_but_alarming: {
      hour: 5,
      fields: {},
      burst: bucketSweep(42, 5),
      variants: [
        user('pentest-svc', 'PENT', 2, '198.51.100.122', HOSTING_ASN, BOTO),
        user('pentest-svc-2', 'PENT', 3, '198.51.100.123', HOSTING_ASN, BOTO),
      ],
    },
  },
};

export const S3_BUCKET_POSTURE_ROUTINE: ThinRoutineStory[] = [
  {
    name: 'posture_scanner',
    source: FP_SCANNER,
    hour: 2,
    fields: {},
    burst: bucketSweep(42, 5),
    variants: sixOf((at) =>
      role(
        'cspm-readonly',
        `bucket-scan-${at + 1}`,
        'CSPB',
        at + 1,
        `192.0.2.${200 + at}`,
        VENDOR_ASN,
        BOTO
      )
    ),
  },
  {
    name: 'compliance_evidence_job',
    source: FP_COMPLIANCE,
    hour: 4,
    fields: {},
    burst: bucketSweep(42, 4),
    variants: sixOf((at) =>
      role(
        'compliance-auditor',
        `evidence-${at + 1}`,
        'COMP',
        at + 1,
        `10.53.${at + 1}.14`,
        CLOUD_ASN,
        GO_SDK
      )
    ),
  },
  {
    name: 'inventory_automation',
    source: FP_INVENTORY,
    hour: 6,
    fields: {},
    burst: bucketSweep(30, 2),
    variants: sixOf((at) =>
      role(
        'inventory-collector',
        `bucket-inventory-${at + 1}`,
        'INVB',
        at + 1,
        `10.54.${at + 1}.12`,
        CLOUD_ASN,
        BOTO
      )
    ),
  },
  {
    name: 'terraform_state_refresh',
    source: FP_INVENTORY,
    hour: 11,
    fields: {},
    burst: bucketSweep(16, 3),
    variants: sixOf((at) =>
      role(
        'ci-terraform',
        `tf-refresh-${at + 1}`,
        'TFR',
        at + 1,
        `10.55.${at + 1}.7`,
        CLOUD_ASN,
        TERRAFORM
      )
    ),
  },
  {
    name: 'engineer_audit_script',
    source: FP_COMPLIANCE,
    hour: 15,
    fields: {},
    burst: bucketSweep(20, 2),
    variants: sixOf((at) =>
      role(
        SSO_ROLE,
        `${ENGINEERS[at]}@corp.example.cloud`,
        'ENGB',
        at + 1,
        `192.0.2.${190 + at}`,
        CORP_ASN,
        CLI
      )
    ),
  },
];
