/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

const STAGED = 'The change is staged until activateChanges runs.';
const NOT_ATOMIC =
  'It reads the allowlist and saves it back, so an allowlist edit another administrator makes in between is lost.';

export const ACTION_DESCRIPTIONS = {
  blockUrl: `Add URLs or domains to the ZIA denylist so ZIA blocks them. ${STAGED} Returns blacklistUrls, the denylist after the change.`,
  unblockUrl: `Remove URLs or domains from the ZIA denylist. ${STAGED} Returns blacklistUrls, the denylist after the change.`,
  blockIp: `Add IP addresses or domains to the ZIA denylist, which holds URLs, domains and IPs in one list. ${STAGED} Returns blacklistUrls, the denylist after the change.`,
  unblockIp: `Remove IP addresses or domains from the ZIA denylist. ${STAGED} Returns blacklistUrls, the denylist after the change.`,
  allowUrl: `Add URLs or domains to the ZIA allowlist. ${NOT_ATOMIC} Entries already on it are skipped, and nothing is saved when all are. ${STAGED} Returns changed, added, alreadyAllowed and whitelistUrls.`,
  removeAllowedUrl: `Remove URLs or domains from the ZIA allowlist (exact match). ${NOT_ATOMIC} Entries not on it are listed in notFound, and nothing is saved when none is. ${STAGED} Returns changed, removed, notFound and whitelistUrls.`,
  lookupUrlClassification:
    'Look up how ZIA classifies up to 100 URLs, domains or IP addresses. Returns per URL its predefined categories (urlClassifications) and the categories that carry a security alert such as phishing or malware (urlClassificationsWithSecurityAlert). Custom categories are not returned; an uncategorized URL returns MISCELLANEOUS_OR_UNKNOWN.',
  activateChanges:
    'Activate the staged ZIA configuration changes so they apply to traffic. Activation publishes every pending edit of the organization, including edits of other administrators. Check getActivationStatus first. Returns status.',
  getSandboxReport:
    'Get the Cloud Sandbox report of a file by its MD5 hash: summary (status, category, classification type such as MALICIOUS or BENIGN and score, file properties) or the full report. A report exists only for a file ZIA analyzed; every call counts against the daily Sandbox report quota. Needs a Sandbox subscription.',
  listUrlCategories:
    'List the ZIA URL categories with their custom URLs. By default it lists only the custom categories; set customOnly to false for every category, which is a large list. Returns id, configuredName, urls and customUrlsCount per category; use getUrlCategory to read one category by its id.',
  getUrlCategory:
    'Get one ZIA URL category by id (a predefined name or CUSTOM_nn) with its custom URLs. Use it to check which URLs a custom category holds. Returns id, configuredName, urls and customUrlsCount.',
  addUrlToCategory: `Add URLs to a custom ZIA URL category (CUSTOM_nn). Only these URLs are added; the rest of the category stays. ${STAGED} Returns the updated category.`,
  removeUrlFromCategory: `Remove URLs from a custom ZIA URL category (CUSTOM_nn). Only these URLs are removed; the rest of the category stays. ${STAGED} Returns the updated category.`,
  getDenylist:
    'Get the whole ZIA denylist (URLs, domains and IP addresses) in one call; the list can be large. Returns blacklistUrls.',
  getAllowlist:
    'Get the whole ZIA allowlist (URLs and domains) in one call. Returns whitelistUrls.',
  getActivationStatus:
    'Get the ZIA activation status of the organization: ACTIVE (nothing pending), PENDING (saved edits are not live yet) or INPROGRESS. Returns status.',
} as const;
