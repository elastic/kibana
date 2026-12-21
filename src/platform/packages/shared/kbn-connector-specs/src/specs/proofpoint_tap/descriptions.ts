/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

const WINDOW =
  'Give exactly one window of at most 1 hour: interval (up to 7 days back), sinceSeconds or sinceTime (within the last hour).';
const SIEM_SIZE =
  'Kibana refuses a response over 1 MB (xpack.actions.maxResponseContentLength) and TAP has no paging: on a busy tenant use a shorter window, e.g. sinceSeconds 300 to 900, or ask the Kibana administrator to raise that setting.';
const SIEM_QUOTA = 'Quota: 1800 calls per 24 hours, shared by the SIEM actions.';

export const ACTION_DESCRIPTIONS = {
  fetchAllEvents: `Fetch every Proofpoint TAP event tied to a known threat in one time window: messagesDelivered, messagesBlocked, clicksPermitted and clicksBlocked, plus queryEndTime. Use it as the main polling source; each event carries threat ids for getThreatSummary or getForensics. ${WINDOW} ${SIEM_SIZE} ${SIEM_QUOTA}`,
  fetchDeliveredMessageEvents: `Fetch Proofpoint TAP messages that reached a mailbox while carrying a known threat, in one time window (messagesDelivered plus queryEndTime). ${WINDOW} ${SIEM_SIZE} ${SIEM_QUOTA}`,
  fetchBlockedMessageEvents: `Fetch Proofpoint TAP messages blocked because they carried a known threat, in one time window (messagesBlocked plus queryEndTime). ${WINDOW} ${SIEM_SIZE} ${SIEM_QUOTA}`,
  fetchPermittedClickEvents: `Fetch Proofpoint TAP clicks on malicious URLs that were allowed through, in one time window (clicksPermitted plus queryEndTime). Use it to find users who clicked a threat. ${WINDOW} ${SIEM_SIZE} Quota: 1800 calls per 24 hours, its own pool.`,
  fetchBlockedClickEvents: `Fetch Proofpoint TAP clicks on malicious URLs that were blocked, in one time window (clicksBlocked plus queryEndTime). ${WINDOW} ${SIEM_SIZE} ${SIEM_QUOTA}`,
  fetchIssues: `Fetch the Proofpoint TAP issues for one time window: delivered threat messages (messagesDelivered) and permitted malicious clicks (clicksPermitted), plus queryEndTime. ${WINDOW} ${SIEM_SIZE} ${SIEM_QUOTA}`,
  getThreatSummary:
    'Get Proofpoint TAP intelligence for one threat id from an event: type, category (impostor, malware, phish, spam), status, severity, actors, families, malware, techniques and brands. A 404 error means TAP has no threat with this id.',
  getForensics:
    'Get Proofpoint TAP forensic reports and indicators of compromise for one threatId or one campaignId: generated plus reports[] with name, type and forensics[] evidence (type, display, malicious, what). Quota: only 50 calls per threat id per 24 hours. A 404 error means the id does not exist.',
  listCampaignIds:
    'List Proofpoint TAP campaigns active in an interval of 30 seconds to 1 day: campaigns[] with id, lastUpdatedAt, notable and verticallyTargeted. One page per call (size and page); there is no total, so ask for the next page until fewer than size come back. Quota: only 50 calls per 24 hours. A 404 error means no campaign was active in the interval. Use getCampaign for the detail of an id.',
  getCampaign:
    'Get one Proofpoint TAP campaign: id, name, description, startDate, campaignMembers[] (threats) and, when known, actors[], malware[] and techniques[]. A 404 error means the campaign does not exist.',
  listVeryAttackedPeople:
    'List the Proofpoint TAP Very Attacked People for 14, 30 or 90 days: users[] with identity and threatStatistics (attackIndex, families), totalVapUsers, averageAttackIndex and vapAttackIndexThreshold. One page per call (size and page). Quota: only 50 calls per 24 hours. Returns names and email addresses.',
  listTopClickers:
    'List the Proofpoint TAP top clickers for 14, 30 or 90 days: users[] with identity and click counts (clickStatistics, or threatStatistics in some responses), and totalTopClickers. One page per call (size and page). Quota: only 50 calls per 24 hours. Returns names and email addresses.',
  decodeUrl:
    'Decode Proofpoint URL Defense rewritten links (urldefense) to their original destination. Returns urls[] in input order, each with encodedUrl, decodedUrl and success, and error for a link that cannot be decoded; messageGuid when TAP knows the message. Changes nothing.',
} as const;
