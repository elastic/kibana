/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Success-path contract coverage for every TI supply response schema registered
 * on a route. Response validation only runs in `env.mode.dev`, so these tests
 * are what CI uses to catch drift between service output and the schema.
 */

import {
  assessRelevanceBodySchema,
  assessRelevanceResponseSchema,
  attributeAlertsEvidenceBodySchema,
  classifySeverityResponseSchema,
  createThreatReportResponseSchema,
  enrichReportCoreResponseSchema,
  enrichTaxonomyResponseSchema,
  extractDiamondResponseSchema,
  extractIocsResponseSchema,
  findThreatReportsResponseSchema,
  getThreatReportResponseSchema,
  listSourcesResponseSchema,
  persistReportFieldsBodySchema,
  readinessResponseSchema,
  updateSourceResponseSchema,
} from '.';

const assessRelevancePayload = {
  is_intelligence: true,
  quality_class: 'intel',
  evidence_tier: 'primary',
  needs_render: false,
  primary_links: ['https://vendor.test/report'],
  has_original_commentary: true,
  reason: 'Original Volt Typhoon IR with IOCs and TTPs.',
  context: {
    mode: 'full',
    original_chars: 1_000,
    selected_chars: 1_000,
    coverage: 1,
  },
};

const extractIocsPayload = {
  count: 1,
  iocs: [
    {
      type: 'domain',
      value: 'evil.example',
      tier: 'discriminating',
      tier_heuristic: 'discriminating',
      tier_basis: 'defanged_source',
    },
  ],
  ioc_set_hash: 'abc123',
};

const extractDiamondPayload = {
  adversary: { signal: 'HIGH', summary: 'FIN7 operators' },
  capability: { signal: 'NONE', summary: '' },
  infrastructure: { signal: 'NONE', summary: '' },
  victim: { signal: 'PARTIAL', summary: 'retail POS environments' },
  signal_count: 2,
  model_id: 'test-connector',
  extracted_at: '2026-09-18T00:00:00.000Z',
  extraction_mode: 'single_call',
  context_mode: 'full',
  context_coverage: 1,
  context_chars: 1_000,
  source_chars: 1_000,
  report_id: 'default:abc',
};

const enrichTaxonomyPayload = {
  categories: ['ransomware'],
  regions: ['europe'],
  relevance: 0.75,
  diamond_suitable: true,
};

const enrichReportCorePayload = {
  categories: ['malware'],
  regions: ['global'],
  relevance: 0.9,
  diamond_suitable: true,
  severity: { level: 'high', score: 75, rationale: 'Confirmed malware campaign.' },
  ...extractIocsPayload,
  anchor_iocs: extractIocsPayload.iocs,
  promotable_count: 1,
  adjudication: {
    provider: 'semantic_model',
    reviewed: 1,
    approved: 1,
    downgraded: 0,
    deterministic_references: 0,
    deferred_unreviewed: 0,
  },
  behaviors: [
    {
      id: 'behavior-id',
      technique_id: 'T1059.003',
      description: 'Executes commands through Windows Command Shell.',
      telemetry_targets: ['process'],
      confidence: 0.9,
      llm_confidence: 0.9,
    },
  ],
  artifacts: [{ type: 'malware_family', value: 'ExampleRAT', context: 'Payload family' }],
  context: { mode: 'full', original_chars: 1_000, selected_chars: 1_000, coverage: 1 },
  model_id: 'test-connector',
  technologies: null,
  adversary_activity: null,
};

const classifySeverityPayload = {
  level: 'critical',
  score: 90,
  rationale: 'Active ransomware campaign with confirmed victims.',
};

const createThreatReportPayload = {
  status: 'ingested',
  content_fingerprint: 'deadbeef',
  report_id: 'default:abc',
  message: 'Report ingested. enrich_threat_report will pick it up on the next workflow run.',
};

const findThreatReportsPayload = {
  items: [
    {
      reportId: 'r1',
      title: 'Report',
      bodyText: 'Body text with indicators',
      severity: { level: 'high', score: 0.8 },
      iocs: [{ type: 'domain', value: 'evil.com' }],
      diamond: { signalCount: 3, suitable: true },
    },
  ],
  nextCursor: null,
};

const getThreatReportPayload = {
  reportId: 'default:abc',
  space_id: 'default',
  content: { title: 'Title', body_text: 'Body' },
  severity: { level: 'medium', score: 0.5 },
};

const readinessPayload = {
  status: 'ready',
  reasonCodes: [],
  lastIngestAt: '2026-09-18T00:00:00.000Z',
  lastEnrichAt: null,
  usableReportCount: 7,
  indicatorEligibleReportCount: 3,
};

const listSourcesPayload = {
  total: 1,
  sources: [
    {
      source_id: 'vendor_api:elastic-security-labs',
      name: 'Elastic Security Labs',
      adapter_type: 'vendor_api',
      enabled: true,
      url: 'https://www.elastic.co/security-labs/rss/feed.xml',
      tags: ['vendor', 'elastic'],
      report_count: 3,
      last_ingested_at: '2026-09-18T00:00:00.000Z',
      env_hits_total: 12,
    },
  ],
};

const updateSourcePayload = {
  source_id: 'vendor_api:elastic-security-labs',
  updated: true as const,
};

describe('threat intel response schemas', () => {
  it('returns the validated assess_relevance success payload', () => {
    expect(assessRelevanceResponseSchema.validate(assessRelevancePayload)).toEqual(
      assessRelevancePayload
    );
  });

  it('returns the validated extract_iocs success payload', () => {
    expect(extractIocsResponseSchema.validate(extractIocsPayload)).toEqual(extractIocsPayload);
  });

  it('returns the validated extract_diamond success payload', () => {
    expect(extractDiamondResponseSchema.validate(extractDiamondPayload)).toEqual(
      extractDiamondPayload
    );
  });

  it('returns the validated enrich_taxonomy success payload', () => {
    expect(enrichTaxonomyResponseSchema.validate(enrichTaxonomyPayload)).toEqual(
      enrichTaxonomyPayload
    );
  });

  it('returns the validated enrich_report_core success payload', () => {
    expect(enrichReportCoreResponseSchema.validate(enrichReportCorePayload)).toEqual(
      enrichReportCorePayload
    );
  });

  describe('enrich_report_core adversary_activity', () => {
    const read = (fields: Record<string, unknown>) =>
      enrichReportCoreResponseSchema.validate({ ...enrichReportCorePayload, ...fields })
        .adversary_activity;

    it.each(['observed', 'potential', null])('accepts %s', (value) => {
      expect(read({ adversary_activity: value })).toBe(value);
    });

    it('rejects a value outside the closed set', () => {
      expect(() => read({ adversary_activity: 'likely' })).toThrow();
    });

    it('reads a payload that leaves it out as null, so the persisted write is never absent', () => {
      expect(read({ adversary_activity: undefined })).toBeNull();
    });
  });

  describe('enrich_report_core technologies', () => {
    const technology = {
      vendor: 'Siemens',
      product: 'SIMATIC WinCC',
      kind: 'host_software',
      platforms: ['windows'],
      evidence_quote: 'Graphics Designer of SIMATIC WinCC before V8.2',
    };

    it('accepts the model label kept as demoted_from, and rejects an unknown one', () => {
      const demoted = { ...technology, demoted_from: 'ot_ics_device' };
      const payload = { ...enrichReportCorePayload, technologies: [demoted] };
      expect(enrichReportCoreResponseSchema.validate(payload).technologies).toEqual([demoted]);
      expect(() =>
        enrichReportCoreResponseSchema.validate({
          ...payload,
          technologies: [{ ...demoted, demoted_from: 'firmware' }],
        })
      ).toThrow();
    });

    it('accepts null, which means not assessed', () => {
      const payload = { ...enrichReportCorePayload, technologies: null };
      expect(enrichReportCoreResponseSchema.validate(payload).technologies).toBeNull();
    });

    it('accepts a payload that carries technologies', () => {
      const payload = { ...enrichReportCorePayload, technologies: [technology] };
      expect(enrichReportCoreResponseSchema.validate(payload).technologies).toEqual([technology]);
    });

    it('accepts an empty array, which means assessed and none named', () => {
      const payload = { ...enrichReportCorePayload, technologies: [] };
      expect(enrichReportCoreResponseSchema.validate(payload).technologies).toEqual([]);
    });

    it('reads a payload that leaves out technologies as null, so the persisted write is never absent', () => {
      const { technologies: _omitted, ...payload } = enrichReportCorePayload;
      expect(enrichReportCoreResponseSchema.validate(payload).technologies).toBeNull();
    });

    it.each([
      'os',
      'host_software',
      'network_appliance',
      'ot_ics_device',
      'cloud_service',
      'saas',
      'library',
    ])('accepts kind %s', (kind) => {
      const payload = { ...enrichReportCorePayload, technologies: [{ ...technology, kind }] };
      expect(() => enrichReportCoreResponseSchema.validate(payload)).not.toThrow();
    });

    it('rejects a kind outside the closed set', () => {
      const payload = {
        ...enrichReportCorePayload,
        technologies: [{ ...technology, kind: 'firmware' }],
      };
      expect(() => enrichReportCoreResponseSchema.validate(payload)).toThrow();
    });

    it('rejects more entries than the cap', () => {
      const payload = {
        ...enrichReportCorePayload,
        technologies: Array.from({ length: 21 }, () => technology),
      };
      expect(() => enrichReportCoreResponseSchema.validate(payload)).toThrow();
    });
  });

  it('accepts an empty optional URL from workflow interpolation', () => {
    expect(
      assessRelevanceBodySchema.validate({
        text: 'Threat report',
        url: '',
      }).url
    ).toBe('');
  });

  it('returns the validated classify_severity success payload', () => {
    expect(classifySeverityResponseSchema.validate(classifySeverityPayload)).toEqual(
      classifySeverityPayload
    );
  });

  it('returns the validated create_threat_report success payload', () => {
    expect(createThreatReportResponseSchema.validate(createThreatReportPayload)).toEqual(
      createThreatReportPayload
    );
  });

  it('returns the validated find_threat_reports success payload', () => {
    expect(findThreatReportsResponseSchema.validate(findThreatReportsPayload)).toEqual(
      findThreatReportsPayload
    );
  });

  it('returns the validated get_threat_report success payload', () => {
    expect(getThreatReportResponseSchema.validate(getThreatReportPayload)).toEqual(
      getThreatReportPayload
    );
  });

  it('returns the validated readiness success payload', () => {
    expect(readinessResponseSchema.validate(readinessPayload)).toEqual(readinessPayload);
  });

  it('returns the validated list_sources success payload', () => {
    expect(listSourcesResponseSchema.validate(listSourcesPayload)).toEqual(listSourcesPayload);
  });

  it('returns the validated update_source success payload', () => {
    expect(updateSourceResponseSchema.validate(updateSourcePayload)).toEqual(updateSourcePayload);
  });

  describe('index validators', () => {
    it('rejects a persist_report_fields index outside .kibana-threat-reports', () => {
      expect(() =>
        persistReportFieldsBodySchema.validate({
          index: '.kibana',
          id: 'default:abc',
          doc: {},
        })
      ).toThrow(/must target \.kibana-threat-reports/);
    });

    it('accepts a persist_report_fields index targeting .kibana-threat-reports', () => {
      expect(() =>
        persistReportFieldsBodySchema.validate({
          index: '.kibana-threat-reports',
          id: 'default:abc',
          doc: {},
        })
      ).not.toThrow();
    });

    it('rejects an attribute_alerts_evidence index outside .kibana-threat-reports', () => {
      expect(() =>
        attributeAlertsEvidenceBodySchema.validate({
          index: '.alerts-security.alerts-default',
          id: 'default:abc',
          window: '7d',
          computedAt: '2026-09-18T00:00:00.000Z',
          iocMatchHits: 1,
          techniqueOverlapHits: 1,
          alertHitsTotal: 2,
        })
      ).toThrow(/must target \.kibana-threat-reports/);
    });

    it('accepts an attribute_alerts_evidence index targeting .kibana-threat-reports', () => {
      expect(() =>
        attributeAlertsEvidenceBodySchema.validate({
          index: '.kibana-threat-reports',
          id: 'default:abc',
          window: '7d',
          computedAt: '2026-09-18T00:00:00.000Z',
          iocMatchHits: 1,
          techniqueOverlapHits: 1,
          alertHitsTotal: 2,
        })
      ).not.toThrow();
    });
  });
});
