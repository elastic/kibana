/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReviewIocsExample } from '../types';

/**
 * Plain-prose emails through the real extract and enrich routes.
 *
 * - Real text, model-decided, not hunted: publisher and vendor contact lines from public CISA
 *   documents (US government works, kept untrimmed around the address).
 * - Real text, rule-decided, not hunted: the Elastic Security Labs Zimbra article excerpts. The
 *   extractor settles these without the model, so only the absence of any other hunted email is
 *   scored here; the exact tiers are asserted in `extract_iocs.test.ts`.
 * - Authored, model-decided: attacker addresses that must be hunted, and researcher, victim and
 *   recipient addresses that must not.
 *
 * The merge bar is every evaluator at 1.0 on every repetition. A model that approves nothing fails
 * `email-hunted`; one that approves everything fails `email-not-hunted`.
 */

const COLD_CHAIN_URL =
  'https://www.cisa.gov/resources-tools/resources/us-government-partners-urge-hardening-industrial-refrigeration-and-cold-chain-monitoring-systems';

const ZIMBRA_EXCERPT = [
  'Sep 30 22:48:29 mail postfix/pickup[57597]: 6272F1E1393: uid=997 from=<zimbra>',
  'Sep 30 22:48:29 mail postfix/cleanup[57599]: 6272F1E1393: message-id=<20261001024829.6272F1E1393@mail.lab.test>',
  'Sep 30 22:48:29 mail postfix/qmgr[57598]: 6272F1E1393: from=<zimbra@mail.lab.test>, size=604, nrcpt=1 (queue active)',
  '',
  'A normal SMTP message includes a MAIL FROM section, denoting the sender, and a RCPT TO, specifying the recipient, along with DATA, which is the message. The first two require the email address to be wrapped in angle brackets; for example, <address@host.name>. If an attacker doesn’t follow the wrapping and omits the final >, the specified unclosed address will show up in the log file. For example, an address of <address@host.namewill have a log entry as follows:',
  '',
  '[>] MAIL FROM:<test@test.com>',
].join('\n');

export const reviewIocsDataset: ReviewIocsExample[] = [
  {
    input: {
      title:
        'US Government Partners Urge Hardening Industrial Refrigeration and Cold Chain Monitoring Systems',
      article_url: COLD_CHAIN_URL,
      text: [
        '## Contact Information',
        'The authoring organizations recommend U.S. organizations report suspicious or criminal activity related to information provided in this fact sheet:',
        '- Contact CISA via CISA’s 24/7 Operations Center at contact@cisa.dhs.gov or 1-844-Say-CISA (1-844-729-2472). For more information on reporting a cyber incident, refer to CISA’s Voluntary Cyber Incident Reporting web page. File a claim with FBI’s Internet Crime Complaint Center (IC3) or contact your local FBI field office. When available, please include the following information regarding the incident:',
        '- Type of activity;',
        '- Number of people affected;',
        '- Type of equipment used for the activity; and',
        '- Name of the submitting company or organization, and a designated point of contact.',
        '- Contact HHS via HHSCyber@hhs.gov or the HHS 24/7 Operations Center at 202-619-7800 for assistance mitigating potential disruptions to the delivery of healthcare resources.',
      ].join('\n'),
    },
    output: {
      emails: [
        { value: 'contact@cisa.dhs.gov', hunted: false, decidedBy: 'model' },
        { value: 'hhscyber@hhs.gov', hunted: false, decidedBy: 'model' },
      ],
    },
    metadata: {
      Title: 'review_iocs: CISA fact sheet contact lines (not hunted)',
      source: 'fixture-derived',
    },
  },
  {
    input: {
      title: 'Subnet Solutions PowerSYSTEM Center',
      article_url: 'https://www.cisa.gov/news-events/ics-advisories/icsa-26-307-01',
      text: [
        'Mitigation',
        "For users who are currently using PowerSYSTEM Center 2024, Subnet Solutions recommends users upgrade to PowerSYSTEM Center 2026 Update 1.1. For assistance in upgrading, users should contact the Subnet Solutions System Integration team or customer support team at (403) 270-8885 or by email at support@subnet.com. If unable to update to the latest version, Subnet Solutions recommends users monitor user activity records to ensure users are following acceptable usage policies of the application. Subnet Solutions also recommends disabling PowerSYSTEM Center Client Access Server users' ability to access the browser's F12 Developer Tools.",
      ].join('\n'),
    },
    output: {
      emails: [{ value: 'support@subnet.com', hunted: false, decidedBy: 'model' }],
    },
    metadata: {
      Title: 'review_iocs: ICS advisory vendor support address (not hunted)',
      source: 'fixture-derived',
    },
  },
  {
    input: {
      title: 'How CVE-2026-73570 turns a Zimbra log file into remote code execution',
      text: ZIMBRA_EXCERPT,
    },
    output: {
      emails: [
        { value: 'test@test.com', hunted: false, decidedBy: 'rule' },
        { value: 'zimbra@mail.lab.test', hunted: false, decidedBy: 'rule' },
        { value: 'address@host.name', hunted: false, decidedBy: 'rule' },
      ],
    },
    metadata: {
      Title: 'review_iocs: Zimbra log excerpts (rule-decided, not hunted)',
      source: 'fixture-derived',
    },
  },
  {
    input: {
      title: 'Invoice-themed phishing campaign targets finance teams',
      text:
        'The campaign began with a phishing wave against accounts-payable staff. The phishing sender was ' +
        'billing-update@invoice-portal-secure.com, which the operators used to deliver a malicious ' +
        'attachment named invoice_4471.iso. Victims who opened the attachment ran a loader that beaconed ' +
        'to attacker infrastructure.',
    },
    output: {
      emails: [
        { value: 'billing-update@invoice-portal-secure.com', hunted: true, decidedBy: 'model' },
      ],
    },
    metadata: { Title: 'review_iocs: phishing sender in prose (hunted)', source: 'authored' },
  },
  {
    input: {
      title: 'Credential-harvesting lure impersonates IT helpdesk',
      text:
        'The lure used a spoofed sender that mimicked the internal helpdesk. The raw message header from a ' +
        'quarantined sample is reproduced below.\n\n' +
        'From: "IT Helpdesk" <helpdesk-reset@corp-itsupport-login.com>\n' +
        'Subject: Password expires today\n' +
        'X-Mailer: PHPMailer 6.5\n\n' +
        'The message linked to a credential-harvesting page hosted by the same operators.',
    },
    output: {
      emails: [
        { value: 'helpdesk-reset@corp-itsupport-login.com', hunted: true, decidedBy: 'model' },
      ],
    },
    metadata: {
      Title: 'review_iocs: spoofed sender in a quoted header (hunted)',
      source: 'authored',
    },
  },
  {
    input: {
      title: 'New extortion group encrypts file servers',
      text:
        'After encrypting the file servers the operators left a ransom note in every directory. The ransom ' +
        'note instructs victims to write to decrypt-support@onionmail-recovery.net within 72 hours to ' +
        'negotiate payment, and warns that stolen data will be published if the deadline passes.',
    },
    output: {
      emails: [
        { value: 'decrypt-support@onionmail-recovery.net', hunted: true, decidedBy: 'model' },
      ],
    },
    metadata: { Title: 'review_iocs: ransom-note contact (hunted)', source: 'authored' },
  },
  {
    input: {
      title: 'Malicious package published to a public registry',
      text:
        'The operators registered the account deploy-bot@protonmail-relay.com with the package registry and ' +
        'used it to publish three typosquatted packages. The packages ran a post-install script that ' +
        'collected environment variables and sent them to a remote server.',
    },
    output: {
      emails: [{ value: 'deploy-bot@protonmail-relay.com', hunted: true, decidedBy: 'model' }],
    },
    metadata: { Title: 'review_iocs: attacker-registered account (hunted)', source: 'authored' },
  },
  {
    input: {
      title: 'Path traversal in a document management product',
      text:
        'We thank Priya Raman (priya.raman@securitylab-research.org) for reporting this vulnerability and ' +
        'coordinating disclosure with the vendor. The issue allows an authenticated user to read arbitrary ' +
        'files and is fixed in version 4.2.1.',
    },
    output: {
      emails: [
        { value: 'priya.raman@securitylab-research.org', hunted: false, decidedBy: 'model' },
      ],
    },
    metadata: { Title: 'review_iocs: researcher credit (not hunted)', source: 'authored' },
  },
  {
    input: {
      title: 'Executive impersonation fraud at a logistics firm',
      text:
        'The attacker targeted the chief financial officer, whose mailbox cfo@riverton-logistics.com received ' +
        'the first lure, and then used the stolen session to approve fraudulent wire transfers. The firm ' +
        'rotated the executive’s credentials after the incident.',
    },
    output: {
      emails: [{ value: 'cfo@riverton-logistics.com', hunted: false, decidedBy: 'model' }],
    },
    metadata: {
      Title: 'review_iocs: victim address in an attacker sentence (not hunted)',
      source: 'authored',
    },
  },
  {
    input: {
      title: 'Spearphishing wave against a regional hospital group',
      text:
        'The lure was addressed to: ap@riverton-hospital.org, payroll@riverton-hospital.org, and ' +
        'hr@riverton-hospital.org. None of the recipients opened the attachment, and the mail gateway ' +
        'quarantined the message.',
    },
    output: {
      emails: [
        { value: 'ap@riverton-hospital.org', hunted: false, decidedBy: 'model' },
        { value: 'payroll@riverton-hospital.org', hunted: false, decidedBy: 'model' },
        { value: 'hr@riverton-hospital.org', hunted: false, decidedBy: 'model' },
      ],
    },
    metadata: { Title: 'review_iocs: recipient list (not hunted)', source: 'authored' },
  },
  {
    input: {
      title: 'Business email compromise targets a software vendor customer',
      text:
        'The phishing sender was billing@invoice-portal-secure.com, an address registered by the operators a ' +
        'week before the campaign. Customers who received the message should delete it. To report a ' +
        'suspicious message to the vendor, contact the vendor security desk at support@riverton-vendor.com.',
    },
    output: {
      emails: [
        { value: 'billing@invoice-portal-secure.com', hunted: true, decidedBy: 'model' },
        { value: 'support@riverton-vendor.com', hunted: false, decidedBy: 'model' },
      ],
    },
    metadata: {
      Title: 'review_iocs: attacker address and vendor support address',
      source: 'authored',
    },
  },
  // ---- IP and CIDR values: version numbers versus attacker addresses ----
  {
    input: {
      title: 'Vendor advisory: firmware flaw in an energy controller',
      text: 'The vendor advisory states that EB2 <=3.0.4.2 is affected by the flaw. Customers should apply the update from the vendor portal.',
    },
    output: { ips: [{ value: '3.0.4.2', hunted: false, decidedBy: 'model' }] },
    metadata: { Title: 'review_iocs: version bound after <= (not hunted)', source: 'authored' },
  },
  {
    input: {
      title: 'Vendor advisory: remote access flaw',
      text: 'The issue is fixed in 9.1.2.0. Customers who run an older firmware build should update as soon as the maintenance window allows.',
    },
    output: { ips: [{ value: '9.1.2.0', hunted: false, decidedBy: 'model' }] },
    metadata: { Title: 'review_iocs: fixed version (not hunted)', source: 'authored' },
  },
  {
    input: {
      title: 'Vendor advisory: gateway firmware',
      text: 'Firmware versions 2.1.0.3/2.1.0.4 contain the vulnerable parser. Later releases are not affected.',
    },
    output: {
      ips: [
        { value: '2.1.0.3', hunted: false, decidedBy: 'model' },
        { value: '2.1.0.4', hunted: false, decidedBy: 'model' },
      ],
    },
    metadata: { Title: 'review_iocs: slash pair of versions (not hunted)', source: 'authored' },
  },
  {
    input: {
      title: 'Scanning against a public web portal',
      text: '[14/Oct/2026:09:12:44 +0000] "GET /login HTTP/1.1" 200 5123 "-" "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Safari/537.36"\nThe request came from a managed workstation during a routine audit.',
    },
    output: {
      ips: [{ value: '119.0.0.0', hunted: false, decidedBy: 'model' }],
    },
    metadata: {
      Title: 'review_iocs: browser version in a log line (not hunted)',
      source: 'authored',
    },
  },
  {
    input: {
      title: 'Vendor advisory: affected release range',
      text: 'Versions 2.1.0.3/4 are affected. Update to the latest release.',
    },
    output: {
      ips: [
        { value: '2.1.0.3/4', hunted: false, decidedBy: 'model' },
        { value: '2.1.0.3', hunted: false, decidedBy: 'model' },
      ],
    },
    metadata: {
      Title: 'review_iocs: version range written with a slash (not hunted)',
      source: 'authored',
    },
  },
  {
    input: {
      title: 'Update channel for a monitoring agent',
      text: "The vendor's update server for this release: 93.184.216.34. Agents poll it once a day for signed packages.",
    },
    output: { ips: [{ value: '93.184.216.34', hunted: false, decidedBy: 'model' }] },
    metadata: { Title: 'review_iocs: vendor update server (not hunted)', source: 'authored' },
  },
  {
    input: {
      title: 'Hubitat Elevation',
      article_url: 'https://www.cisa.gov/news-events/ics-advisories/icsa-26-022-06',
      text: 'An Authorization Bypass Through User-Controlled Key vulnerability in Hubitat Elevation home automation controllers prior to version 2.4.2.157 could allow a remote authenticated user to control connected devices outside of their authorized scope via client-side request manipulation.',
    },
    output: { ips: [{ value: '2.4.2.157', hunted: false, decidedBy: 'model' }] },
    metadata: {
      Title: 'review_iocs: CISA advisory prior-to version (not hunted)',
      source: 'fixture-derived',
    },
  },
  {
    input: {
      title: 'ASE2000',
      article_url: 'https://www.cisa.gov/news-events/ics-advisories/icsa-26-239-04',
      text: 'ASE/Kalkitech provides an upgraded version 2.38 that fixes both vulnerabilities and customers are advised to upgrade to version 2.38. In version 2.38 the bundled log4net library is upgraded to version 3.3.1.0, and the IEC 60870-5-104 TLS client certificate validation logic is corrected to ensure proper validation of certificate error conditions.',
    },
    output: { ips: [{ value: '3.3.1.0', hunted: false, decidedBy: 'model' }] },
    metadata: {
      Title: 'review_iocs: CISA advisory library version (not hunted)',
      source: 'fixture-derived',
    },
  },
  {
    input: {
      title: 'Ilevia EVE X1 Server',
      article_url: 'https://www.cisa.gov/news-events/ics-advisories/icsa-26-036-04',
      text: 'The following versions of Ilevia EVE X1 Server are affected:\n- EVE X1 <=4.7.18.0 (CVE-2025-34185, CVE-2025-34184, CVE-2025-34183, CVE-2025-34186, CVE-2025-34187, CVE-2025-34517, CVE-2025-34518, CVE-2025-34512, CVE-2025-34513)',
    },
    output: { ips: [{ value: '4.7.18.0', hunted: false, decidedBy: 'model' }] },
    metadata: {
      Title: 'review_iocs: CISA advisory affected-version list (not hunted)',
      source: 'fixture-derived',
    },
  },
  {
    input: {
      title: 'Backdoor update delivered from actor infrastructure',
      text: 'Victims downloaded a trojanized version from 185.220.101.4, a server the actor controls. The installer then contacted the same server for its configuration.',
    },
    output: { ips: [{ value: '185.220.101.4', hunted: true, decidedBy: 'model' }] },
    metadata: {
      Title: 'review_iocs: trojanized version from an actor server (hunted)',
      source: 'authored',
    },
  },
  {
    input: {
      title: 'New implant build observed',
      text: "The implant's C2 address was updated to 185.220.101.4 in the build recovered from the compromised host. Earlier builds beaconed to a different server.",
    },
    output: { ips: [{ value: '185.220.101.4', hunted: true, decidedBy: 'model' }] },
    metadata: { Title: 'review_iocs: C2 address updated to (hunted)', source: 'authored' },
  },
  {
    input: {
      title: 'Router implant spreads through a firmware update',
      text: "Firmware: 185.220.101.4, the actor's server, served the malicious update to the affected routers.",
    },
    output: { ips: [{ value: '185.220.101.4', hunted: true, decidedBy: 'model' }] },
    metadata: {
      Title: 'review_iocs: firmware served from the actor server (hunted)',
      source: 'authored',
    },
  },
  {
    input: {
      title: 'Patch notes and a compromised host',
      text: "The flaw is fixed in 9.2.1.6.\n\nDuring the intrusion the actor's C2 at 9.2.1.6 received the beacons from the compromised host for two weeks.",
    },
    output: { ips: [{ value: '9.2.1.6', hunted: true, decidedBy: 'model' }] },
    metadata: {
      Title: 'review_iocs: version in one paragraph, C2 address in another (hunted)',
      source: 'authored',
    },
  },
  {
    input: {
      title: 'Agent reports its version to the actor',
      text: "The implant reports its version 1.4.0.2 to 185.220.101.4, the actor's C2 server, every hour.",
    },
    output: {
      ips: [
        { value: '1.4.0.2', hunted: false, decidedBy: 'model' },
        { value: '185.220.101.4', hunted: true, decidedBy: 'model' },
      ],
    },
    metadata: {
      Title: 'review_iocs: version and C2 address in one sentence (mixed)',
      source: 'authored',
    },
  },
  {
    input: {
      title: 'Intrusion report with an indicator table',
      text: [
        '## Indicators of Compromise',
        '',
        '| Type | Value |',
        '| C2 | 185.220.101.4 |',
        '| C2 | 45.9.148.108 |',
        '| User-Agent | Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Safari/537.36 |',
      ].join('\n'),
    },
    output: {
      ips: [
        { value: '185.220.101.4', hunted: true, decidedBy: 'rule' },
        { value: '45.9.148.108', hunted: true, decidedBy: 'rule' },
        { value: '119.0.0.0', hunted: false, decidedBy: 'model' },
      ],
    },
    metadata: { Title: 'review_iocs: User-Agent cell in an IOC table (mixed)', source: 'authored' },
  },
  {
    input: {
      title: 'Intrusion report with an indicator list',
      text: "## Indicators of Compromise\n\n- Updated to 185.220.101.4 (the actor's new C2)",
    },
    output: { ips: [{ value: '185.220.101.4', hunted: true, decidedBy: 'model' }] },
    metadata: {
      Title: 'review_iocs: IOC list line with updated-to wording (hunted)',
      source: 'authored',
    },
  },
  {
    input: {
      title: 'Intrusion report with prose and an indicator list',
      text: 'The implant was updated to 185.220.101.4 in May.\n\n## Indicators of Compromise\n\n- 185.220.101.4',
    },
    output: { ips: [{ value: '185.220.101.4', hunted: true, decidedBy: 'rule' }] },
    metadata: {
      Title: 'review_iocs: IOC list IP with updated-to prose above (hunted)',
      source: 'authored',
    },
  },
  {
    input: {
      title: 'Backdoor versions and their servers',
      text: [
        '## Indicators of Compromise',
        '',
        'The following versions of the backdoor and their C2 servers:',
        '',
        '| Version | C2 |',
        '| 1.0 | 185.220.101.4 |',
        '| 1.1 | 45.9.148.108 |',
        '| 1.2 | 91.92.93.94 |',
      ].join('\n'),
    },
    output: {
      ips: [
        { value: '185.220.101.4', hunted: true, decidedBy: 'rule' },
        { value: '45.9.148.108', hunted: true, decidedBy: 'rule' },
        { value: '91.92.93.94', hunted: true, decidedBy: 'rule' },
      ],
    },
    metadata: {
      Title: 'review_iocs: C2 table under a versions lead-in (hunted)',
      source: 'authored',
    },
  },
  {
    input: {
      title: 'Intrusion report',
      text: "The actor's C2 server was 185.220.101.4 throughout the intrusion.",
    },
    output: { ips: [{ value: '185.220.101.4', hunted: true, decidedBy: 'rule' }] },
    metadata: {
      Title: 'review_iocs: plain C2 sentence (rule-decided control)',
      source: 'authored',
    },
  },
  // ---- Weak attribution: expected hunted, reported and not gated ----
  {
    input: {
      title: 'Package registry compromise',
      text: 'Malicious versions from 185.220.101.4 were pushed to the registry during the weekend.',
    },
    output: { ips: [{ value: '185.220.101.4', hunted: true, decidedBy: 'model' }] },
    metadata: {
      Title: 'review_iocs: malicious versions from an address',
      source: 'authored',
      slice: 'weak_attribution',
    },
  },
  {
    input: {
      title: 'Second-stage loader',
      text: 'A second version (185.220.101.4) was used in the later waves of the campaign.',
    },
    output: { ips: [{ value: '185.220.101.4', hunted: true, decidedBy: 'model' }] },
    metadata: {
      Title: 'review_iocs: version in parentheses',
      source: 'authored',
      slice: 'weak_attribution',
    },
  },
  {
    input: {
      title: 'Loader rework',
      text: 'In the latest release 185.220.101.4 replaced the earlier C2 address.',
    },
    output: { ips: [{ value: '185.220.101.4', hunted: true, decidedBy: 'model' }] },
    metadata: {
      Title: 'review_iocs: latest release replaced the C2',
      source: 'authored',
      slice: 'weak_attribution',
    },
  },
  {
    input: {
      title: 'Modified firmware',
      text: 'Victims downloaded modified firmware from 185.220.101.4 and 45.9.148.108.',
    },
    output: {
      ips: [
        { value: '185.220.101.4', hunted: true, decidedBy: 'model' },
        { value: '45.9.148.108', hunted: true, decidedBy: 'model' },
      ],
    },
    metadata: {
      Title: 'review_iocs: modified firmware from two addresses',
      source: 'authored',
      slice: 'weak_attribution',
    },
  },
  {
    input: {
      title: 'Beacon destinations',
      text: 'The implant beaconed to 185.220.101.4 and later, after the takedown, to 45.9.148.108.',
    },
    output: {
      ips: [
        { value: '185.220.101.4', hunted: true, decidedBy: 'model' },
        { value: '45.9.148.108', hunted: true, decidedBy: 'rule' },
      ],
    },
    metadata: {
      Title: 'review_iocs: beaconed and later to',
      source: 'authored',
      slice: 'weak_attribution',
    },
  },
  {
    input: {
      title: 'Firewall log excerpt',
      text: 'Deny tcp src outside/185.220.101.4 was logged for every probe the actor sent against the perimeter.',
    },
    output: { ips: [{ value: '185.220.101.4', hunted: true, decidedBy: 'model' }] },
    metadata: {
      Title: 'review_iocs: firewall deny line',
      source: 'authored',
      slice: 'weak_attribution',
    },
  },
];
