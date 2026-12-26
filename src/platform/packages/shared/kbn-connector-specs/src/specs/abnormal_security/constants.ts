/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export const ABNORMAL_SECURITY_CONNECTOR_TYPE_ID = '.abnormal_security';
export const VENDOR = 'Abnormal';

/** Abnormal regions and the API host of each (the servers of the Abnormal REST API spec). */
export const REGION_HOSTS = {
  us: 'api.abnormalplatform.com',
  eu: 'eu.rest.abnormalsecurity.com',
} as const;
export const REGIONS = ['us', 'eu'] as const;
export type Region = (typeof REGIONS)[number];
export const DEFAULT_REGION: Region = 'us';

export const API_PREFIX = '/v1';

/*
 * Connector safety caps, not Abnormal limits: the Abnormal REST API states no limit for these
 * inputs, so the connector bounds them and Abnormal validates the values below the cap.
 */
export const FILTER_MAX = 512;
export const NAME_MAX = 512;
export const SUBJECT_MAX = 1024;
export const ID_MAX = 128;
export const PAGE_SIZE_MAX = 100;
export const PAGE_NUMBER_MAX = 100000;

/** Abnormal limit from the API spec. */
export const CASE_COMMENT_MAX = 4000;

export const THREAT_TOPICS = [
  'Billing Account Update',
  'Covid-19 Related Attack',
  'Cryptocurrency',
  'Invoice',
  'Invoice Inquiry',
] as const;

export const THREAT_ATTACK_TYPES = [
  'Internal-to-Internal Attacks (Email Account Takeover)',
  'Spam',
  'Spam Bomb',
  'Reconnaissance',
  'Scam',
  'Social Engineering (BEC)',
  'Phishing: Credential',
  'Invoice/Payment Fraud (BEC)',
  'Malware',
  'Extortion',
  'Phishing: Sensitive Data',
  'Other',
] as const;

/** Abuse campaigns take the threat attack types without Spam Bomb. */
export const CAMPAIGN_ATTACK_TYPES = [
  'Internal-to-Internal Attacks (Email Account Takeover)',
  'Spam',
  'Reconnaissance',
  'Scam',
  'Social Engineering (BEC)',
  'Phishing: Credential',
  'Invoice/Payment Fraud (BEC)',
  'Malware',
  'Extortion',
  'Phishing: Sensitive Data',
  'Other',
] as const;

export const ATTACK_VECTORS = [
  'Link',
  'Attachment',
  'Text',
  'Others',
  'Attachment with Zipped File',
  'QR Code',
  'Calendar Invite',
] as const;

export const ATTACK_STRATEGIES = [
  'Name Impersonation',
  'Internal Compromised Email Account',
  'External Compromised Email Account',
  'Spoofed Email',
  'Unknown Sender',
  'Covid 19 Related Attack',
] as const;

export const IMPERSONATED_PARTIES = [
  'VIP',
  'Assistants',
  'Employee (other)',
  'Brand',
  'Known Partners',
  'Automated System (Internal)',
  'Automated System (External)',
  'Unknown Partner',
  'None / Others',
] as const;

export const CUSTOMER_OVERRIDES = ['Custom AI Model', 'Custom Rule', 'Customer Blocklist'] as const;

export const CASE_STATUS_ACTIONS = [
  'action_required',
  'acknowledge_resolved',
  'acknowledge_in_progress',
  'acknowledge_not_an_attack',
  'remediated_externally',
] as const;

export const RESOLUTION_STATUSES = [
  'UNKNOWN',
  'TRUE_POSITIVE',
  'FALSE_POSITIVE',
  'TRUE_FALSE_POSITIVE',
] as const;
