/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** Model-facing action descriptions: what the action does, when to use it, what it returns. */
export const ACTION_DESCRIPTIONS = {
  listDetections:
    'List Upwind threat detections (OPEN only unless status says otherwise), filtered by severity, type, category, asset, cloud provider and first or last seen time. Returns every match in one response, so pass minLastSeenTime and other filters. Use getDetection for triggers and evidences. Use listDetections for open (confirmed) detections on an asset or in a time window; use listThreatEvents for the pending queue and searchStories for detections grouped into incidents.',
  getDetection:
    'Get one Upwind threat detection by ID with its triggers, evidences, MITRE attacks and affected resource. A threat event ID from listThreatEvents is also a detection ID.',
  updateDetection:
    'Archive one Upwind threat detection by ID (only reopening its story with updateStories reopens it). Returns the detection and outcome archived or skipped (already archived). Fails when the answer does not show the detection archived.',
  listThreatEvents:
    'List Upwind threat events (PENDING detections) by cloud account, category, severity, asset and first or last seen time. One page per call: page and perPage (50 by default, at most 100); a page shorter than perPage is the last, and a full last page is followed by an empty one. Use it to page through pending events; for open detections use listDetections.',
  searchStories:
    'Search Upwind threat stories (correlated detections) by severity, status, create_time or update_time. Returns one page of stories (20 by default, about 2 KB each with 30 detection_ids) and metadata.next_cursor; stop when a page has no items. Status and severity come back in lower case. Use it to see detections grouped into incidents; the detection IDs inside go to getDetection.',
  getStory:
    'Get one Upwind threat story by ID with its description, severity, status (open or archived), status_reason and detection_ids.',
  updateStories:
    'Archive (with statusReason and detectionsAction) or reopen one Upwind threat story; reopening also reopens its archived detections. Returns the story and outcome updated or skipped (already in that state). Fails when the answer does not show the story in the new state.',
  getAsset:
    'Get one Upwind inventory asset by its Upwind asset ID (for example resource.upwind_asset_id of a detection). Returns id, resource_type and raw_data.',
  searchAssets:
    'Search Upwind inventory assets with attribute conditions such as id, name, resource_type, cloud_provider or cloud_account_id. Values are case-sensitive (cloud_provider aws, not AWS). Returns one page ordered by id, with custom tags in custom_tags (key=value strings), and metadata.next_cursor; stop paging when a page has no items.',
  updateAsset:
    'Replace all custom tags of one Upwind inventory asset with the list given ([] removes them). Read the current tags first with searchAssets (condition id eq the asset ID; custom_tags lists them as key=value strings) and send the full list. Fails when the answer does not list the asset.',
  searchConfigurationFindings:
    'Search Upwind configuration (posture) findings by status, severity, asset, rule, compliance framework or cloud provider. Returns one page of findings (10 by default, about 5 KB each) and metadata.next_cursor.',
  getConfigurationFinding:
    'Get one Upwind configuration finding by ID (the id of a search item works) with its rule, framework, resource, status and severity. Returns a longer composite id and more framework fields than the search item.',
  listVulnerabilityFindings:
    'Search Upwind vulnerability findings by CVE, severity (low, medium, high, critical, unclassified), asset, exploitability, fix availability, package or image (values in lower case). Returns one page of findings (10 by default, at most 30, about 2 KB each) and metadata.next_cursor; sort by severity, epss_severity or first_seen_time (default first_seen_time:asc).',
  getVulnerabilityFinding:
    'Get one Upwind vulnerability finding by ID (it starts with uvf-): CVE details, package, image, affected resource and remediation. The answer uses upper-case values (CLOUD_SCANNER, AWS_LAMBDA_FUNCTION) and scores as strings; severity, scan_at_stage, tracking_id and status can be missing, so read severity from listVulnerabilityFindings.',
  searchApiEndpoints:
    'Search API endpoints Upwind discovered in your cloud by method, domain, authentication state, internet ingress, vulnerabilities, sensitive data or asset (method and cloud_provider in upper case: GET, AWS). Returns one page of endpoints and metadata.next_cursor; stop when a page has no items. The cursor is one timestamp, so endpoints sharing it can be skipped between pages: use a large limit or narrower conditions to read every endpoint.',
  searchAsmFindings:
    'Search Upwind attack surface findings (types api and cloud_exposure) by impact level (such as public_exposure, not a severity), mode (such as read), asset, cloud account, domain or endpoint. Returns findings one page at a time with metadata.next_cursor.',
  createMalwareIndicators:
    'Create SHA-1 file hash indicators in Upwind: allow marks a file as clean, detect as malicious. Hashes that already exist with the same action are skipped; one with the other action fails the call before anything is created. Returns created and skipped hashes. Fails, naming the hashes, when the answer does not list every hash it was asked to create.',
  searchMalwareIndicators:
    'Search Upwind malware file hash indicators by hash, action (allow, detect) or create_time; use it to check whether a hash is already an indicator. Returns one page of indicators and metadata.next_cursor.',
  listPolicies:
    'Search Upwind threat policies by name, policy_id, source_type, severity or is_enabled. Returns policy_id, name, severity and is_enabled, one page with metadata.next_cursor.',
  updatePolicy:
    'Enable or disable one Upwind threat policy for the whole organization; only the enabled flag changes. Returns the policy and outcome updated or skipped (already in that state). Fails when the answer does not show the new enabled flag.',
} as const;
