/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

const PAGE = 'One page per call: returns data, offset, limit and total.';
const CANDIDATE =
  'Changes the candidate configuration only; nothing is enforced until pushCandidateConfig runs.';
const PUT =
  'Sends the whole object in one PUT: omitted optional fields are removed, so read it first and send every field to keep.';
const IN_USE = 'One still used by a group or rule answers 409: remove the reference first.';

export const ACTION_DESCRIPTIONS = {
  listFolders:
    'List the tenant folders (for example Mobile Users, Remote Networks) with their parent. Use a name as the folder input of other actions; Shared, for objects every folder uses, can be missing from the list. ' +
    PAGE,
  listAddresses: `List address objects of a folder; name returns that one object instead of a page (404 when none matches). Use it to find an id. ${PAGE}`,
  createAddress: `Create an address object (IP, CIDR, range, wildcard or FQDN) in a folder. Returns the object with its id. ${CANDIDATE}`,
  updateAddress: `Replace an address object by id. ${PUT} ${CANDIDATE}`,
  deleteAddress: `Delete an address object by id. ${IN_USE} ${CANDIDATE}`,
  listAddressGroups: `List address groups of a folder with their static members or dynamic filter; name returns that one object instead of a page (404 when none matches). ${PAGE}`,
  createAddressGroup: `Create a static (member names) or dynamic (tag filter) address group. ${CANDIDATE}`,
  updateAddressGroup: `Add or remove members of a static address group by id: reads the group, merges the changes and sends it back in one PUT. A concurrent change between the read and the write is overwritten. ${CANDIDATE}`,
  deleteAddressGroup: `Delete an address group by id. ${IN_USE} ${CANDIDATE}`,
  listTags: `List tags of a folder; name returns that one object instead of a page (404 when none matches). ${PAGE}`,
  createTag: `Create a tag; tags label objects and rules and drive dynamic address groups. ${CANDIDATE}`,
  updateTag: `Replace a tag by id. ${PUT} ${CANDIDATE}`,
  deleteTag: `Delete a tag by id. ${IN_USE} ${CANDIDATE}`,
  listExternalDynamicLists: `List external dynamic lists of a folder; name returns that one object instead of a page (404 when none matches). ${PAGE}`,
  createExternalDynamicList: `Create an external dynamic list: a hosted feed of IPs, domains or URLs refreshed on a schedule, or a predefined list. Feeds that need a password are not supported. ${CANDIDATE}`,
  updateExternalDynamicList: `Replace an external dynamic list by id. ${PUT} A feed password set in the console is removed. ${CANDIDATE}`,
  deleteExternalDynamicList: `Delete an external dynamic list by id. ${IN_USE} ${CANDIDATE}`,
  listSecurityRules: `List security rules of a folder in the pre or post rulebase; name returns that one object instead of a page (404 when none matches). ${PAGE}`,
  createSecurityRule: `Create a security rule at the top of the pre or post rulebase. The zone, address, user, application, service and category lists are required; pass ["any"] to match all. ${CANDIDATE}`,
  updateSecurityRule: `Replace a security rule by id. ${PUT} The zone, address, user, application, service and category lists are required; pass ["any"] to match all. disabled is required: send the current value, false enables the rule. Send negateSource, negateDestination, profileGroup, schedule, sourceHip, destinationHip, tenantRestrictions, enabledDevices, logSetting, logStart and logEnd again, or the update removes them or resets them to the tenant defaults. ${CANDIDATE}`,
  deleteSecurityRule: `Delete a security rule by id. ${CANDIDATE}`,
  listCustomUrlCategories: `List custom URL categories of a folder with their entries; name returns that one object instead of a page (404 when none matches). ${PAGE}`,
  listUrlCategories:
    'List the predefined URL filtering categories (for example malware, phishing). Returns the whole list as an array of {value, type}.',
  createUrlCategory: `Create a custom URL category; a rule that denies it blocks its URLs. ${CANDIDATE}`,
  updateUrlCategory: `Replace a custom URL category by id; to add a URL, send the current list plus the new one. type and list are required, and list cannot be empty. ${PUT} ${CANDIDATE}`,
  deleteUrlCategory: `Delete a custom URL category by id. ${IN_USE} ${CANDIDATE}`,
  listQuarantinedDevices:
    'List the quarantined devices; filter by host id or serial number. Returns an array of {host_id, serial_number}.',
  quarantineHost:
    'Add a device to the quarantined devices list by GlobalProtect host id. Reverse with releaseQuarantinedHost.',
  releaseQuarantinedHost: 'Remove a device from the quarantined devices list by host id.',
  pushCandidateConfig:
    'Push the candidate configuration of the named folders so staged changes take effect; only the changes of the administrators or service accounts in admin are pushed. Starts a job: follow it with getConfigJob.',
  getConfigJob:
    'Read a configuration job by id: status_str (ACT, PEND, FIN), result_str (OK, FAIL...), percent and summary. Poll until status_str is FIN. An unknown id fails with 500.',
  listConfigVersions: `List configuration versions (pushed configurations) with version, date and administrator. A person or a workflow can roll back to one. One page per call: total counts only the items of that page, so increase offset by limit until a page is empty.`,
  rollbackRunningConfig:
    'Push an earlier configuration version to the named folders or devices; starts a job, follow it with getConfigJob.',
  getUser:
    'Look up a user in a Cloud Identity Engine directory domain by attribute (for example User Principal Name). Takes pageNum and pageSz when a search matches many users. Needs a directory connected to Cloud Identity Engine.',
} as const;
