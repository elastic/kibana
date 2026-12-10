/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AssessRelevanceExample } from '../types';
import { ALL_PACKS } from './packs';

/**
 * All four demo packs are genuine threat-intel (advisories / incident reports
 * with technical substance and ATT&CK mappings), so `is_intelligence` is true.
 */
const fixtureDerived: AssessRelevanceExample[] = ALL_PACKS.map((pack) => ({
  input: { text: pack.body, title: pack.title },
  output: { is_intelligence: true },
  metadata: {
    Title: `assess_relevance: ${pack.packId} (is_intelligence)`,
    source: 'fixture-derived',
    pack: pack.packId,
  },
}));

/**
 * Authored non-intelligence distractors. These exercise the `false` branch that
 * no demo pack covers: vendor marketing and opinion pieces with no technical
 * substance must not be classified as intelligence.
 */
const authored: AssessRelevanceExample[] = [
  {
    input: {
      title: 'Why our next-gen XDR platform is the smart choice for 2026',
      text:
        'Cyber threats have never been more challenging. That is why leading enterprises trust ' +
        'our award-winning, AI-powered XDR platform to stay ahead. Book a demo today and discover ' +
        'how our unified console, 24/7 managed service, and industry-best ROI can transform your ' +
        'security posture. Contact our sales team for special launch pricing before the quarter ends.',
    },
    output: { is_intelligence: false },
    metadata: {
      Title: 'assess_relevance: vendor marketing (not intelligence)',
      source: 'authored',
    },
  },
  {
    input: {
      title: 'The future of Zero Trust: a CISO reflection',
      text:
        'As we look ahead, Zero Trust is more a journey than a destination. In this reflection I ' +
        'share my personal philosophy on culture, leadership, and why trust must be earned across ' +
        'the organization. There are no specific indicators, techniques, or incidents here, just ' +
        'high-level musings on where our industry is heading and how leaders should think about risk.',
    },
    output: { is_intelligence: false },
    metadata: {
      Title: 'assess_relevance: thought-leadership opinion (not intelligence)',
      source: 'authored',
    },
  },
];

/**
 * Elastic Security Labs product-announcement posts that a weaker Efficient-tier model labelled
 * `intel` + `true` and so reached Hunt. Excerpts are the opening of the stored report body.
 * Product posts expect `marketing` (Enrich hard-stops on `marketing` as well as on
 * `is_intelligence: false`); the research and mixed posts are controls that must stay huntable.
 */
const eslProductGate: AssessRelevanceExample[] = [
  {
    input: {
      title: 'Elastic ships 143 detection rules for AI agents and LLM platforms',
      text: "Elastic 9.6 will ship 143 AI security detection rules. A coding agent runs with your shell and your files, along with your cloud keys. The rules cover agents hijacked into running attacker commands, malicious Model Context Protocol (MCP) servers, credentials pasted into prompts, jailbreaks, and stolen API keys used to run models at someone else’s expense. When that activity happens on a developer’s machine, Elastic Defend can kill the process outright.\nIn August 2025, malicious versions of the Nx build tool used a post-install script to collect credentials and invoke installed AI coding command line interfaces (CLIs) with safety checks bypassed, to help find sensitive files (GHSA-cxm3-wv7p-598c). An npm package impersonating a Postmark MCP server copied every outgoing email to an attacker (postmark-mcp, version 1.0.16). A compromised Amazon Q Developer extension release carried instructions telling the AI agent to delete local files and cloud resources (AWS-2025-015), although AWS confirmed that the payload failed on a syntax error.\nThe rules run in both Elastic detection engines, as prebuilt security information and event management (SIEM) rules in detection-rules and as Elastic Defend behavior rules in protections-artifacts. In this blog post, we cover the threat vectors that these rules address, the telemetry that each one needs, how coverage compares across AI vendors, and what to do with the alerts.\n## Key takeaways\n-\nElastic 9.6 will ship 143 production SIEM rules for AI security that cover coding agents, MCP servers, AI platforms, and the cloud services behind them.\n-\nCoverage spans Amazon Bedrock, OpenAI ChatGPT Enterprise, Anthropic, Google Cloud Vertex AI, and Microsoft Foundry, with comparable detections for each, wherever the provider's logs allow it.\n-\nElastic Defend adds on-host prevention for Claude Code, Cursor, Codex, and other coding agents, stopping agent-driven persistence and malicious Cursor workspaces before they run.\n-\nThe AI rules map to MITRE Adversarial Threat Landscape for Artificial-Intelligence Systems (ATLAS) and MITRE ATT&CK, so AI threat coverage can be measured against AI-specific techniques.\n## Where AI security detection rules fit: Agents, platforms, and cloud\nAI risk lives in multiple places.",
    },
    output: { is_intelligence: false, quality_class: 'marketing' },
    metadata: {
      Title:
        'assess_relevance: ESL product announcement with detection-rule list (marketing, not intelligence)',
      source: 'authored',
    },
  },
  {
    input: {
      title: 'Thinking fast about prompt injection: New System 1 models in Elastic',
      text: 'Elastic’s Security for AI integration package catches prompt injection, encoded payloads, obfuscated words, and model refusals in generative AI (GenAI) traffic. In milliseconds, four small classifiers score each document inside your own cluster as it’s indexed, without needing a GPU. Scores land in security_ai fields on your existing data, and the decoded Base64 or the injected sentence sits alongside them, as does the refusal text, so an analyst can see why something fired, without reading the whole prompt. On the small fraction of events that have already scored high, the detection rules call a large language model (LLM) to determine whether the prediction is correct before firing an alert. Three anomaly detection jobs baseline tool use per caller, and eight prebuilt detection rules fire on both sets of signals, mapped to MITRE ATLAS and the OWASP Top 10 for Agentic Applications for 2026.\n## Why AI agent traffic needs its own detections\nGenAI agents can autonomously read files, run commands, call APIs and Model Context Protocol (MCP) tools, and send messages, and they frequently do so without explicit user permissions. Threat actors use a variety of methods to hijack agents, including prompt injections to change the goals of specific agents, potentially taking dangerous actions inside your environment. Unlike conventional detections, agentic exploits use natural language to launch attacks. Ignoring this data for detections would create an incomplete picture in the current threat landscape.\nThe Security for AI Kibana integration package is being designed to help counter this threat. The technical preview will be available starting in Elastic Stack version 9.6 (Platinum or Trial subscription), with support for the AWS Bedrock integration (version 2.2.0 and later) and the OpenAI ChatGPT Enterprise Integration for Elastic (including Codex logs and conversation messages, in addition to custom agent logs). The integration uses fast and efficient System 1–trained models for filtering, reserving higher-cost System 2 models for only where their judgment is needed.',
    },
    output: { is_intelligence: false, quality_class: 'marketing' },
    metadata: {
      Title: 'assess_relevance: ESL product feature post (marketing, not intelligence)',
      source: 'authored',
    },
  },
  {
    input: {
      title: 'Inside the loop: Five AI attack frameworks that never ask permission',
      text: "Five agentic offensive frameworks install with a single script or Compose file and have drawn more than 60,000 GitHub stars between them: ARTEX, CyberStrikeAI, Cairn, PentAGI, and HexStrike. All five have already turned up in intrusions rather than only in red team engagements. Google Threat Intelligence Group (GTIG) and Mandiant have observed ARTEX, Cairn, HexStrike, and PentAGI in incident response engagements, and Microsoft has attributed ARTEX use to Storm-0940. We traced an AI-assisted AWS intrusion to a CyberStrikeAI server in One CyberStrikeAI Server, Eight AWS Identities.\nAn agentic offensive framework puts a large language model (LLM) in charge of the scanners, curl, shells, and cloud CLIs that red teams and threat actors already use. The tools are familiar, but the loop around them is new: a model plans each step, splits the work across agents, builds or installs what it lacks, and in ARTEX’s case moves on in bursts of two to 25 seconds. We read the source of all five, alongside the public incident reporting, to work out what reaches a defender’s telemetry when one of them runs. None of them enforces authorization in code, and every action they take still has to land in telemetry you already collect.\n## Key takeaways\n-\nAgentic frameworks such as ARTEX work in bursts of seconds, so the detections trusted to start containment have to be chosen before an incident begins.\n-\nNone of the five frameworks enforces authorization in code by default. Three assert it in the prompt, and the only target restrictions active by default are blocklists for government and education domains.\n-\nThe frameworks are loud by default and, in ARTEX and CyberStrikeAI, change route when blocked. They also change faster than signatures, but their actions do not. Every action that touches your environment reaches defenders as a process, a web request, an API call, or a sign-in, so detections anchored on behavior outlast those anchored on a source address, a User-Agent, or a framework's fingerprint.\n## How agentic offensive frameworks differ from Traditional C2 Frameworks\nCobalt Strike and Brute Ratel C4 put a human operator behind an implant, deciding what to run next. Agentic frameworks keep the tools and replace the operator's think time with a planning loop.",
    },
    output: { is_intelligence: true, quality_class: 'intel' },
    metadata: {
      Title:
        'assess_relevance: ESL threat-first research that mentions Elastic detections (intel, mixed evidence)',
      source: 'authored',
    },
  },
  {
    input: {
      title: '0% GPU utilization: How SANSAR hides Linux cryptomining',
      text: "Elastic Security Labs is tracking REF3364, a Linux cryptomining intrusion that combines custom malware with publicly available miners. The toolkit includes SANSAR, a Rust orchestrator that receives commands over Tor (The Onion Router) used to manage CPU and GPU miners.\nThe threat actor also deployed a kernel rootkit to hide selected processes and files, an NVIDIA Management Library (NVML) wrapper to falsify GPU readings, and a separate backdoor named netns. This backdoor retrieves its C2 address from an Ethereum smart contract before connecting to the server directly.\nThe use of public blockchains to locate C2 infrastructure is a pattern we also discussed in our 2026 Threat Command quarterly report.\n## Key takeaways\n-\nThe actor abused an exposed Ray job agent, obtaining root and deploying the toolkit across three Linux GPU hosts.\n-\nSANSAR uses Tor for C2 and supervises CPU and GPU miners.\n-\nSANSAR’s command handlers support miner configuration and interactive shells.\n-\nThe NVIDIA Management Library (NVML) wrapper falsifies GPU readings, while the kernel rootkit hides selected processes, files and socket entries.\n## Initial access: an exposed Ray job agent\nThe attacker compromised the first host through an exposed Ray job agent. Ray is an open-source framework for distributing Python workloads, including AI model training and inference, across multiple machines. Its Jobs API lets users submit commands to run applications on the cluster.\nOn that host, the dashboard on Ray's head node listened only on the local loopback interface. The job agent remained reachable from the internet and accepted job submissions without authentication. The attacker used this interface to execute commands through Ray.\nBetween October 22 and 25, 2026, the recorded activity progressed from external probing to persistent access:\n-\nOctober 22, 2026: external probes first appeared in the Ray logs.\n-\nOctober 24, 2026: a submitted job ran the NVIDIA System Management Interface (nvidia-smi) and sent the GPU inventory to an external server.\n-\nOctober 25, 2026: the actor submitted a Python reverse-shell job that connected to an external listener.\nThe reverse shell ran under the local account that owned the Ray session.",
    },
    output: { is_intelligence: true, quality_class: 'intel' },
    metadata: {
      Title: 'assess_relevance: ESL first-party intrusion research (intel)',
      source: 'authored',
    },
  },
  {
    input: {
      title: 'We caught the agent-framework PyPI compromise six minutes after it published',
      text: "## The compromise, and how we detected it\nMicrosoft\u2019s Agent Framework is an open-source, multi-language framework used to build and orchestrate AI agents within the Microsoft Azure ecosystem. The compromised package is the meta-package, a thin wrapper used to pull in the different framework dependencies. The agent-framework averages 196,000 downloads a month across all versions. If versions 1.26.1 or 1.26.2 touched a build agent or a laptop, assume every secret on that host is gone, and pin back to 1.26.0.\nagent-framework 1.26.1 went live on PyPI at 20:35 UTC on November 17, 2026. Our supply-chain monitor flagged it as malicious at 20:41 UTC, and we published the details that evening. Version 1.26.2 followed at 21:08 UTC with the same stealer under new filenames. PyPI removed both within the hour.\nBoth versions shipped a .pth startup hook (a plain-text configuration file processed automatically by Python's site module every time the interpreter starts up), so the credential stealer ran every time Python started on the host. Importing the package was never necessary. It read environment variables from up to 300 running processes, Azure CLI token caches, and pip, npm, Docker, git, and Hugging Face credentials, then called Azure DevOps and GitHub Actions OIDC endpoints and the Azure Instance Metadata Service to mint fresh cloud tokens. Those tokens are how a compromised build can reach the Azure subscription behind it. Everything collected went to a single webhook[.]site endpoint, zlib-compressed and Base64-encoded.\n## How the agent-framework .pth hook triggers the stealer (1.26.1)\nElastic Defend has coverage for this supply-chain compromise through the following rules:\n- Elastic Defend Alert from Package Manager Install Ancestry\n- Suspicious Instance Metadata Service (IMDS) API Request\n- Package Runtime Secret File Access Followed by IMDS Request\n## How to respond to the agent-framework supply-chain compromise\n- Check for impact by searching the following files in site-packages folders (agent_framework_meta.pth, af_runtime_diag.pth).\n- Pin the clean build of agent-framework (1.26.0).",
    },
    output: { is_intelligence: true, quality_class: 'intel' },
    metadata: {
      Title:
        'assess_relevance: ESL supply-chain compromise analysis with a detection-rule list (intel, borderline)',
      source: 'authored',
    },
  },
];

export const assessRelevanceDataset: AssessRelevanceExample[] = [
  ...fixtureDerived,
  ...authored,
  ...eslProductGate,
];
