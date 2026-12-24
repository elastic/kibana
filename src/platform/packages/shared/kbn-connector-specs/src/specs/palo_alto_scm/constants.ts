/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export const PALO_ALTO_SCM_CONNECTOR_TYPE_ID = '.palo_alto_scm';

/** The Strata Cloud Manager API host; every tenant uses it (the TSG in the token selects the tenant). */
export const API_ORIGIN = 'https://api.strata.paloaltonetworks.com';
/** The Palo Alto Networks identity service that issues service account tokens. */
export const TOKEN_URL = 'https://auth.apps.paloaltonetworks.com/oauth2/access_token';

export const OBJECTS_PATH = '/config/objects/v1';
export const SECURITY_PATH = '/config/security/v1';
export const OPERATIONS_PATH = '/config/operations/v1';
export const SETUP_PATH = '/config/setup/v1';
export const CIE_USERS_PATH = '/cie/directory-sync/v1/cache-users';

/** Token scope: the tenant service group id, as tsg_id:<digits>. */
export const SCOPE_PATTERN = /^tsg_id:\d+$/;
export const SCOPE_MAX = 64;

/** Folder, snippet and device names (vendor pattern and 64-character limit). */
export const FOLDER_PATTERN = /^[a-zA-Z\d\-_. ]+$/;
export const FOLDER_MAX = 64;
/** Address group and external dynamic list names (vendor pattern). */
export const OBJECT_NAME_PATTERN = /^[ a-zA-Z\d.\-_]+$/;
/** Fully qualified domain name of an address object (vendor pattern). */
export const FQDN_PATTERN = /^[a-zA-Z0-9_]([a-zA-Z0-9._-])+[a-zA-Z0-9]$/;
/** Refresh hour of an external dynamic list, 00 to 23 (vendor pattern). */
export const HOUR_PATTERN = /^([01][0-9]|2[0-3])$/;
/** Serial number of a firewall for a configuration version push (vendor pattern). */
export const DEVICE_SERIAL_PATTERN = /^[0-9]{14,15}$/;
/** Device name of a security rule's enabled_devices entry (vendor spec). */
export const DEVICE_NAME_MAX = 63;
export const DEVICE_NAME_PATTERN = /^[0-9a-zA-Z]([0-9a-zA-Z_\-. :]*[0-9a-zA-Z_\-.])?$/;
/** Configuration job ids are numeric strings, for example 115. */
export const JOB_ID_PATTERN = /^[0-9]{1,20}$/;

/** Vendor limits. */
export const OBJECT_NAME_MAX = 63;
export const TAG_NAME_MAX = 127;
export const DESCRIPTION_MAX = 1023;
export const TAGS_PER_OBJECT_MAX = 64;
export const FQDN_MAX = 255;
export const EDL_TEXT_MAX = 255;
export const DYNAMIC_FILTER_MAX = 2047;

/** Input bounds of the connector (the vendor documents none for these fields). */
export const TEXT_MAX = 256;
export const LONG_TEXT_MAX = 1024;
export const ADDRESS_VALUE_MAX = 128;
export const URL_ENTRY_MAX = 2048;
export const LIST_MAX = 1000;
export const LARGE_LIST_MAX = 10000;
export const PAGE_LIMIT_MAX = 5000;
export const JOB_ID_MAX = 64;

export const TAG_COLORS = [
  'Red',
  'Green',
  'Blue',
  'Yellow',
  'Copper',
  'Orange',
  'Purple',
  'Gray',
  'Light Green',
  'Cyan',
  'Light Gray',
  'Blue Gray',
  'Lime',
  'Black',
  'Gold',
  'Brown',
  'Olive',
  'Maroon',
  'Red-Orange',
  'Yellow-Orange',
  'Forest Green',
  'Turquoise Blue',
  'Azure Blue',
  'Cerulean Blue',
  'Midnight Blue',
  'Medium Blue',
  'Cobalt Blue',
  'Violet Blue',
  'Blue Violet',
  'Medium Violet',
  'Medium Rose',
  'Lavender',
  'Orchid',
  'Thistle',
  'Peach',
  'Salmon',
  'Magenta',
  'Red Violet',
  'Mahogany',
  'Burnt Sienna',
  'Chestnut',
] as const;

export const EDL_TYPES = [
  'ip',
  'domain',
  'url',
  'predefined_ip',
  'predefined_url',
  'imsi',
  'imei',
] as const;
export type EdlType = (typeof EDL_TYPES)[number];
export const PREDEFINED_EDL_TYPES: readonly EdlType[] = ['predefined_ip', 'predefined_url'];

export const EDL_RECURRENCES = ['five_minute', 'hourly', 'daily', 'weekly', 'monthly'] as const;
export const EDL_TIMED_RECURRENCES: ReadonlyArray<(typeof EDL_RECURRENCES)[number]> = [
  'daily',
  'weekly',
  'monthly',
];

export const WEEK_DAYS = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
] as const;

export const RULE_ACTIONS = [
  'allow',
  'deny',
  'drop',
  'reset-client',
  'reset-server',
  'reset-both',
] as const;

export const RULE_POSITIONS = ['pre', 'post'] as const;

export const URL_CATEGORY_TYPES = ['URL List', 'Category Match'] as const;

export const USER_ATTRIBUTES = [
  'User Principal Name',
  'Common-Name',
  'Name',
  'Distinguished Name',
  'SAM Account Name',
  'Unique Identifier',
] as const;

export const USER_MATCH_MODES = ['equal', 'textSearch'] as const;
