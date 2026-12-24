/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

const PAGE =
  'One page per call (limit sets the page size, 25 when not set): pass the returned offset back to read the next page.';
const SCAN_ID = 'Returns scanId for getScanResult.';
const SANDBOX_ID =
  'providerSlug and vmSlug come from listSandboxProviders. Returns sandboxTaskId for sandboxTaskStatus. Uses sandbox quota.';

export const ACTION_DESCRIPTIONS = {
  getAccountFeatures:
    'Return the features and quotas of the PolySwarm plan behind the API key (download, hunting, sandbox, metadata search and their limits). Use it before a plan-gated action or when an action fails with a 401 or 403 message (invalid API key, or a feature the plan lacks).',
  searchHash:
    'Look up the existing multi-engine verdict of a file by sha256, sha1 or md5 (no new scan). Returns found and the artifact records as PolySwarm sends them: PolyScore (0.0 only for known-good), detections, malware family, first and last seen. found is false, not an error, when PolySwarm has no record. A sha1 or md5 matching several samples is refused as ambiguous: use the sha256. The answer for a sample that was detonated in a sandbox can be several MB: above the Kibana response limit (xpack.actions.maxResponseContentLength, 1 MB by default) the action fails with an error that names the setting.',
  searchUrl:
    'Look up the existing verdict of a URL (no new scan). Send the plain URL: defanged values (hxxp, [.]) do not match. Returns found and the records as PolySwarm sends them; found is false, not an error, when PolySwarm has no record.',
  scanFile: `Upload a file (standard base64, about 7.5 MB at most) for a new multi-engine scan. A single-file zip or 7zip archive, or a protected PDF, is opened first with archiveType and archivePassword. Uses scan quota: try searchHash first. ${SCAN_ID}`,
  scanUrl: `Submit a URL (plain, refanged) for a new multi-engine scan. Every call starts a new scan and uses quota: try searchUrl first. ${SCAN_ID}`,
  getScanResult:
    'Return one scan by scanId as PolySwarm sends it, plus scanState: failed when failed is true, finished when window_closed is true, otherwise running; ask again later. Act on the verdict only when scanState is finished. One lookup per call, the connector never waits.',
  rescanHash: `Start a new scan of a file PolySwarm already holds, by sha256, sha1 or md5, with the current engines. Files only: rescan a URL with rescanById. Uses scan quota. ${SCAN_ID}`,
  rescanById: `Start a new scan from an earlier scanId (file or URL); the only way to rescan a URL. Uses scan quota. ${SCAN_ID}`,
  searchIoc: `Search the sandbox indicator index by ip, domain, imphash or MITRE ttp (at least one) and return the matching sample sha256 values, or artifact records with withArtifacts. Send plain (refanged) indicators. ${PAGE}`,
  searchMetadata: `Search the metadata index with a field:value query in Elasticsearch query string syntax (boolean logic, ranges, wildcards), for example polyunite.malware_family:Emotet. Field names are case-sensitive and unknown fields are ignored. include and exclude pick the returned fields. ${PAGE}`,
  getIocsByHash:
    'Return the indicators PolySwarm sandboxes saw for a sample by sha256, sha1 or md5, in iocs: ips, urls, ttps (MITRE techniques) and imphash (the import hash, an empty string when there is none). An empty result is normal for a sample never detonated. A sha1 or md5 matching several samples is refused as ambiguous: use the sha256.',
  downloadArtifact:
    'Download a sample by sha256, sha1 or md5 and return it as base64 (inert text, never run) with its size in bytes. A sample larger than the Kibana connector response limit (xpack.actions.maxResponseContentLength, 1 MB by default) fails with an error that names the setting. PolySwarm withholds known-good files.',
  createRuleset:
    'Create a YARA ruleset from a name, the YARA rules text and an optional description. Returns rulesetId for startLiveHunt, startHistoricalHunt and getRuleset. PolySwarm does not check the name for duplicates: two rulesets can have the same name.',
  getRuleset:
    'Return one ruleset by rulesetId with its name, description, YARA text and livescan_id (not null while a live hunt runs on it).',
  listRulesets: `List the account's rulesets, optionally by part of the name, status active (a live hunt runs) or favorites. Each row has id, livescan_id, rule_count, historical_hunt_count and new_results_count. ${PAGE} The offset is an opaque cursor: never make one up (a number is refused).`,
  updateRuleset:
    'Change the name, YARA text or description of a ruleset; only the fields given are sent (at least one) and the other fields keep their values. PolySwarm keeps no earlier version: read it with getRuleset first if it may be needed again.',
  deleteRuleset:
    'Delete a ruleset by rulesetId. Returns rulesetId and result (the whole ruleset, with deleted true). A running live hunt is not stopped first; PolySwarm refusing the delete is returned as an error. Cannot be undone.',
  startLiveHunt:
    'Start a live hunt for a ruleset: new samples are matched against its YARA rules. PolySwarm may replace the live hunt that is running when you start another: check listRulesets first. Returns liveHuntId. Uses hunting quota; stop it with stopLiveHunt.',
  stopLiveHunt:
    'Stop the live hunt of a ruleset. The ruleset and its results are kept; start it again with startLiveHunt.',
  getLiveHuntResults: `List live hunt matches, optionally for one liveHuntId, the last since seconds (0 or empty is all retained results) and a malware family. Each row has id (for deleteLiveFeed), livescan_id, sha256, rule_name and created. ${PAGE}`,
  deleteLiveFeed:
    'Delete live hunt results by the id values of rows from getLiveHuntResults. Permanent: there is no restore.',
  startHistoricalHunt:
    'Start a historical hunt of a ruleset over the existing corpus, windowDays 30, 60, 90 or 180 back (empty is the plan maximum). Returns huntId for getHistoricalHunt and getHistoricalHuntResults. Uses hunting quota.',
  getHistoricalHunt:
    'Return a historical hunt by huntId as PolySwarm sends it: status, window_days, rule_id and source_rule_changed. The connector never waits; ask again until status is final.',
  getHistoricalHuntResults: `List the matches of a historical hunt, optionally by rule name, malware family and PolyScore bounds. Each row has id, historicalscan_id, sha256, rule_name and created. ${PAGE}`,
  listSandboxProviders:
    'List the sandbox providers (slug, name, tool) and their virtual machines available to the account; the providers differ by account (for example cape and polyswarm-sandbox). The sandbox actions take providerSlug and vmSlug from here.',
  sandboxFile: `Upload a file (standard base64, about 7.5 MB at most) and detonate it in a PolySwarm sandbox. A single-file zip, or a protected PDF, is opened first with archiveType and archivePassword. ${SANDBOX_ID}`,
  sandboxUrl: `Detonate a URL (plain, refanged) in a PolySwarm sandbox; browser edge is the only browser offered. ${SANDBOX_ID}`,
  sandboxArtifact: `Detonate a sample PolySwarm already holds, without uploading it, by artifactId: the id of a record returned by searchHash (artifacts[].id). Starts the sandbox task in the sandbox given by providerSlug and vmSlug. networkEnabled turns internet access in the VM on or off. ${SANDBOX_ID}`,
  sandboxTaskStatus:
    'Return a summary of a sandbox task by sandboxTaskId: status (PENDING, STARTED, DELAYED, COLLECTING_DATA, SUCCEEDED, FAILED, TIMEDOUT, FAILED_REIMBURSED or TIMEDOUT_REIMBURSED), ids, hashes, configuration and, once finished, a summary of the report: signatures (name, description, severity), dropped files, a flat list of the first 50 processes, counts of the behavior summary and of the network lists, and the first hosts and domains. Texts are cut to 300 characters and lists to 25 entries, each list with its real total (for example droppedTotal); these cuts are limits of this connector. PolySwarm suggests asking every 30 seconds; the connector never waits. A finished file detonation is about 7.5 MB at PolySwarm: a Kibana administrator must raise xpack.actions.maxResponseContentLength (1 MB by default) to at least 10 MB, otherwise the action fails with an error that names the setting.',
  sandboxTaskLatest:
    'Return a summary of the most recent sandbox task for a sha256 in a named sandbox (for example cape), with its status and, once finished, the same report summary as sandboxTaskStatus (texts cut to 300 characters, lists to 25 entries with their real totals). A finished file detonation is about 7.5 MB at PolySwarm: a Kibana administrator must raise xpack.actions.maxResponseContentLength (1 MB by default) to at least 10 MB, otherwise the action fails with an error that names the setting.',
};
