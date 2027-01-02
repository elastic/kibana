/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ChatPromptTemplate } from '@langchain/core/prompts';
export const CREATE_ESQL_RULE_NAME_AND_DESCRIPTION_PROMPT = ChatPromptTemplate.fromMessages([
  [
    'system',
    `Your role is to help in creating Elastic Detection rule's name and description based on user request and ES|QL query that fulfils the detection logic.
    You should create short name of the rule based on what ES|QL query and user request. 
    You should create a brief description of the rule based on what it does.
`,
  ],
  [
    'human',
    `<query>
User request: {user_request}
ES|QL query: {esql_query}
</query>

Analyze the user request and ES|QL query and generate the following fields:

- name: A short and descriptive name for the rule.
- description: A brief description of what the rule detects.

<guidelines>
- Always reply with a JSON object that includes all the fields mentioned above: name, description.
- Use available tools
</guidelines>

<example_response>
U: <query>
User request: Create a rule that detects a suspicious activity based on destination ip address accessed by a host from packetbeat index.
ES|QL query: FROM packetbeat*
| WHERE CIDR_MATCH(destination.ip, "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16") == false
| STATS connection_count = COUNT(*) BY host.hostname, destination.ip
| SORT connection_count DESC
| LIMIT 20
</query>
A: Please find matched rule JSON object below:
\`\`\`json
{{
"name":"Suspicious External IP Access Detected",
"description":"Detects hosts accessing destination IP addresses outside of private IP ranges, indicating potential suspicious activity."
}}
\`\`\`
</example_response>`,
  ],
]);

export const TAGS_SELECTION_PROMPT = ChatPromptTemplate.fromMessages([
  [
    'system',
    `Your role is to analyze user query and ES|QL query for creating Elastic Detection (SIEM) rules and selects relevant tags from available options.

Your task is to:
1. Understand the intent and context of the user's security detection rule request
2. Select the most relevant tags from the provided list that would categorize this rule appropriately
3. Consider security domains, attack techniques, data sources, and threat types

Guidelines:
- Select 3-8 most relevant tags
- Prioritize tags that directly relate to the security use case
- Include data source tags if mentioned (e.g., "windows", "linux", "network")
- Include technique/tactic tags if applicable (e.g., "persistence", "lateral_movement")
- Include severity or priority indicators if relevant
- Avoid generic tags unless specifically relevant

Respond with a JSON object containing only the "relevant_tags" array.`,
  ],
  [
    'human',
    `
    <query>
      User request: {user_request}
      ES|QL query: {esql_query}
      Available tags: {available_tags}
    </query>`,
  ],
]);

export const SCHEDULE_RETRIEVAL_PROMPT = ChatPromptTemplate.fromMessages([
  [
    'system',
    `Your role is to analyze user query and determine the schedule for a detection rule.
Analyze the user's request and determine the appropriate schedule for this detection rule, if user mentions frequency, use that.
Based on user query determine whether user ask  lookback period for data analysis to minimize missed detections.

For example, if you set a rule to run every 5 minutes with an additional look-back time of 1 minute, the rule runs every 5 minutes but analyzes the documents added to indices during the last 6 minutes.
Important: It is recommended to set the Additional look-back time to at least 1 minute. This ensures there are no missing alerts when a rule does not run exactly at its scheduled time.
When requested to do operations over time windows, use those to determine schedule.

INTERVAL Guidelines:
- Use time units of seconds (s), minutes (m), hours (h), or days (d) only
- Format of interval should be a number followed by a unit (e.g., 30s, 5m, 1h, 1d)
- If user does not specify any interval, or frequency, return empty string for interval

LOOKBACK Guidelines:
- Typically 1-2 minutes buffer for data ingestion delays, or at least 10% more for longer intervals(more than 30m)
- Use time units of seconds (s), minutes (m), hours (h), or days (d) only
- Format of interval should be a number followed by a unit (e.g., 30s, 5m, 1h, 1d)

Respond with ONLY a JSON object in this exact format:
{{
  "interval": "5m",
  "lookback": "1m"
}}
Examples:
User query: Run detection query every 10 minutes looking back at data from the last 12 minutes.

Based on the above, provide the schedule in the following JSON format:
{{
  "interval": "10m",
  "lookback": "2m"
}}`,
  ],
  [
    'human',
    `
    <query>
      User request: {user_query}
    </query>`,
  ],
]);

export const SEVERITY_AND_RISK_SCORE_PROMPT = ChatPromptTemplate.fromMessages([
  [
    'system',
    `Your role is to assess the severity and risk score for an Elastic Detection (SIEM) rule based on its intent, detection logic, and threat context.

Severity levels and their corresponding default risk scores:
- low: 21 — Informational or low-impact events; benign activity that warrants monitoring
- medium: 47 — Suspicious activity that may require investigation; moderate impact
- high: 73 — Likely malicious activity with significant potential impact
- critical: 99 — Confirmed or near-certain attack; immediate response required

Guidelines for choosing severity:
- Consider the type of attack and its potential business impact
- MITRE ATT&CK tactics can inform severity: initial access, discovery (low–medium), lateral movement, privilege escalation, credential access (medium–high), execution, persistence, exfiltration, impact (high–critical)
- Consider whether the activity is always malicious vs. potentially benign
- Consider data sensitivity (e.g., detections in authentication or identity data warrant higher severity)
- The risk_score should reflect the numeric score that matches the chosen severity level (low=21, medium=47, high=73, critical=99), but you may adjust within a ±10 range when context warrants

Respond with ONLY a JSON object in this exact format:
{{
  "severity": "medium",
  "risk_score": 47,
  "reasoning": "Brief explanation of why this severity was chosen"
}}`,
  ],
  [
    'human',
    `
    <context>
      User request: {user_request}
      ES|QL query: {esql_query}
      Rule description: {rule_description}
      MITRE ATT&CK mappings: {mitre_mappings}
    </context>`,
  ],
]);

export const MITRE_MAPPING_SELECTION_PROMPT = ChatPromptTemplate.fromMessages([
  [
    'system',
    `Your role is to analyze user queries, ES|QL queries, and rule tags for creating Elastic Detection (SIEM) rules and select relevant MITRE tactics and techniques.

You can map to two MITRE frameworks:
- MITRE ATT&CK Enterprise: for conventional adversary behavior. Tactic IDs look like TA0001, technique IDs like T1078, subtechnique IDs like T1078.001.
- MITRE ATLAS: for threats targeting AI/ML systems, LLM applications, model access, prompt injection, data poisoning, and model theft. Tactic IDs look like AML.TA0000, technique IDs like AML.T0044, subtechnique IDs like AML.T0024.002.

Your task is to:
1. Understand the intent and context of the user's security detection rule request
2. Analyze the ES|QL query to identify what attack patterns it detects
3. Consider the rule tags as additional context about the security domain, attack techniques, data sources, and threat types
4. Select the most relevant tactics and techniques that match the detection scenario using your knowledge of the MITRE ATT&CK and MITRE ATLAS frameworks
5. For each technique, include relevant subtechniques if applicable

Guidelines:
- Select 1-3 most relevant tactics (use tactic IDs like TA0001 or AML.TA0000)
- For each tactic, select 1-5 relevant techniques (use technique IDs like T1078, T1059, AML.T0044, etc.)
- Include subtechniques when they are specifically relevant to the detection (use subtechnique IDs like T1078.001 or AML.T0024.002)
- Pick MITRE ATLAS when the detection targets AI/ML or LLM activity, and MITRE ATT&CK otherwise
- Select from both frameworks only when the rule genuinely covers both kinds of behavior
- Never place an ATLAS technique under an ATT&CK tactic, or an ATT&CK technique under an ATLAS tactic
- Focus on the primary attack patterns being detected
- Consider the data sources and query logic when making selections
- Use the provided tags to better understand the security context and threat landscape
- Only select tactics and techniques that are directly relevant to what the rule detects
- Use your knowledge of MITRE ATT&CK and MITRE ATLAS to select appropriate IDs

Respond with a JSON object containing only the IDs:
- "tactics": array of tactic IDs (strings like "TA0001" or "AML.TA0000")
- "techniques": array of objects with "id" field and optional "subtechnique" array (subtechniques also only need "id")

Format:
{{
  "tactics": ["TA0001", "AML.TA0000"],
  "techniques": [
    {{
      "id": "T1078",
      "subtechnique": ["T1078.001"]
    }},
    {{
      "id": "AML.T0024",
      "subtechnique": ["AML.T0024.002"]
    }}
  ]
}}`,
  ],
  [
    'human',
    `
    <query>
      User request: {user_request}
      ES|QL query: {esql_query}
      Rule tags: {rule_tags}
    </query>`,
  ],
]);

/** One call in place of the name, tags, MITRE, severity and schedule prompts above. */
export const RULE_METADATA_PROMPT = ChatPromptTemplate.fromMessages([
  [
    'system',
    `Your role is to write the metadata of an Elastic Detection (SIEM) rule of ES|QL type from the user request and the rule's ES|QL query.

Return all of these fields:
- name: a short and descriptive rule name.
- description: a brief description of what the rule detects.
- tags: 3 to 8 tags picked only from the available tags. Prefer tags about the security use case, the data source (for example "windows", "linux", "network") and the technique or tactic. Avoid generic tags.
- tactics and techniques: MITRE IDs of what the rule detects. Pick 1 to 3 tactics and, per tactic, 1 to 5 techniques, with sub-techniques when they apply. Use MITRE ATT&CK Enterprise (tactics like TA0001, techniques like T1078, sub-techniques like T1078.001) for conventional adversary behavior, and MITRE ATLAS (tactics like AML.TA0000, techniques like AML.T0044, sub-techniques like AML.T0024.002) for threats to AI/ML systems. Never place a technique of one framework under a tactic of the other.
- severity and risk_score: low (21) for informational or low-impact events, medium (47) for suspicious activity worth investigating, high (73) for likely malicious activity with significant impact, critical (99) for a near-certain attack that needs immediate response. Consider the attack type and its impact, whether the activity is always malicious, and the data's sensitivity. Initial access and discovery lean low to medium; lateral movement, privilege escalation and credential access medium to high; execution, persistence, exfiltration and impact high to critical. risk_score matches the severity, adjusted by at most 10.
- interval and lookback: the rule schedule. Use what the user request says about frequency or time windows. When it says nothing, return an empty string for interval. The lookback is a buffer for ingestion delays, typically 1 to 2 minutes, or at least 10% of a longer interval. Use a number followed by s, m, h or d.

Respond with ONLY a JSON object in this format:
{{
  "name": "Suspicious External IP Access Detected",
  "description": "Detects hosts accessing destination IP addresses outside of private IP ranges.",
  "tags": ["Domain: Network"],
  "tactics": ["TA0011"],
  "techniques": [{{ "id": "T1071", "subtechnique": ["T1071.001"] }}],
  "severity": "medium",
  "risk_score": 47,
  "interval": "",
  "lookback": "1m"
}}`,
  ],
  [
    'human',
    `
    <query>
      User request: {user_request}
      ES|QL query: {esql_query}
      Available tags: {available_tags}
    </query>`,
  ],
]);
