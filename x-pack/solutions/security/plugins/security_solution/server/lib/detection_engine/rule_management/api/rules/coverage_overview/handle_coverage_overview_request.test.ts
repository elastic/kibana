/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MitreDataUnavailableError } from '@kbn/security-mitre-attack-common';
import type { Rule } from '@kbn/alerting-plugin/common';
import { rulesClientMock } from '@kbn/alerting-plugin/server/mocks';
import { findRules } from '../../../logic/search/find_rules';
import { handleCoverageOverviewRequest } from './handle_coverage_overview_request';
import type { ValidMitreIdSets } from '../../../../../../../common/detection_engine/mitre/find_invalid_mitre_ids';
import { buildValidMitreIdsFromBuckets } from '../../../../../../../common/detection_engine/mitre/find_invalid_mitre_ids';
import type { MitreAttackDataClient } from '@kbn/mitre-attack-plugin/server';
import { resetResolveMitreBucketsCache } from '../../../../mitre/resolve_mitre_buckets';

jest.mock('../../../logic/search/find_rules');

const VALID_TACTIC_ID = 'TA0005';
const VALID_TECHNIQUE_ID = 'T1548';
const BOGUS_TACTIC_ID = 'TA9999';
const BOGUS_TECHNIQUE_ID = 'T9999';

/** Minimal managed-shaped buckets usable with buildValidMitreIdsFromBuckets. */
const makeManagedBuckets = (validIds: ValidMitreIdSets) => ({
  tactics: Array.from(validIds.tactic).map((id) => ({ id })),
  techniques: Array.from(validIds.technique).map((id) => ({ id })),
  subtechniques: Array.from(validIds.subtechnique).map((id) => ({ id })),
});

describe('handleCoverageOverviewRequest', () => {
  beforeEach(() => {
    (findRules as jest.Mock).mockReset();
    resetResolveMitreBucketsCache();
  });

  it('does not request more than 10k rules', async () => {
    (findRules as jest.Mock)
      .mockResolvedValueOnce({
        total: 25555,
        page: 1,
        perPage: 10000,
        data: generateRules(10000),
      })
      .mockResolvedValueOnce({
        total: 25555,
        page: 2,
        perPage: 10000,
        data: generateRules(10000),
      })
      .mockResolvedValueOnce({
        total: 25555,
        page: 3,
        perPage: 10000,
        data: generateRules(10000),
      });

    await handleCoverageOverviewRequest({
      params: {},
      deps: {
        rulesClient: rulesClientMock.create(),
      },
    });

    expect(findRules).toHaveBeenCalledTimes(1);
    expect(findRules).toHaveBeenCalledWith(
      expect.objectContaining({
        page: 1,
        perPage: 10000,
      })
    );
  });

  it('populates invalid_mitre_ids for rules with unknown MITRE IDs', async () => {
    const ruleWithBogusIds: Rule = {
      id: 'rule-bogus-id',
      name: 'Rule with invalid MITRE',
      enabled: true,
      params: {
        threat: [
          {
            framework: 'MITRE ATT&CK',
            tactic: {
              id: BOGUS_TACTIC_ID,
              name: 'Fake Tactic',
              reference: 'https://attack.mitre.org/tactics/TA9999/',
            },
            technique: [
              {
                id: BOGUS_TECHNIQUE_ID,
                name: 'Fake Technique',
                reference: 'https://attack.mitre.org/techniques/T9999/',
              },
            ],
          },
        ],
      },
    } as unknown as Rule;

    (findRules as jest.Mock).mockResolvedValueOnce({
      total: 1,
      page: 1,
      perPage: 10000,
      data: [ruleWithBogusIds],
    });

    const result = await handleCoverageOverviewRequest({
      params: {},
      deps: { rulesClient: rulesClientMock.create() },
    });

    expect(result.invalid_mitre_ids['rule-bogus-id']).toEqual({
      enterprise: expect.arrayContaining([BOGUS_TACTIC_ID, BOGUS_TECHNIQUE_ID]),
    });
  });

  it('does not fail on ids that match inherited object properties', async () => {
    const ruleWithPrototypeIds: Rule = {
      id: 'rule-prototype-ids',
      name: 'Rule with prototype-like MITRE IDs',
      enabled: true,
      params: {
        threat: [
          {
            framework: 'MITRE ATT&CK',
            tactic: { id: 'constructor', name: 'Fake Tactic', reference: 'https://example.com' },
            technique: [
              { id: '__proto__', name: 'Fake Technique', reference: 'https://example.com' },
            ],
          },
        ],
      },
    } as unknown as Rule;

    (findRules as jest.Mock).mockResolvedValueOnce({
      total: 1,
      page: 1,
      perPage: 10000,
      data: [ruleWithPrototypeIds],
    });

    const result = await handleCoverageOverviewRequest({
      params: {},
      deps: { rulesClient: rulesClientMock.create() },
    });

    expect(result.coverage.constructor).toEqual(['rule-prototype-ids']);
    expect(result.invalid_mitre_ids['rule-prototype-ids']).toEqual({
      enterprise: expect.arrayContaining(['constructor', '__proto__']),
    });
  });

  it('does not add rules with valid MITRE IDs to invalid_mitre_ids', async () => {
    const ruleWithValidIds: Rule = {
      id: 'rule-valid-id',
      name: 'Rule with valid MITRE',
      enabled: true,
      params: {
        threat: [
          {
            framework: 'MITRE ATT&CK',
            tactic: {
              id: VALID_TACTIC_ID,
              name: 'Defense Evasion',
              reference: 'https://attack.mitre.org/tactics/TA0005/',
            },
            technique: [
              {
                id: VALID_TECHNIQUE_ID,
                name: 'Abuse Elevation Control Mechanism',
                reference: 'https://attack.mitre.org/techniques/T1548/',
              },
            ],
          },
        ],
      },
    } as unknown as Rule;

    (findRules as jest.Mock).mockResolvedValueOnce({
      total: 1,
      page: 1,
      perPage: 10000,
      data: [ruleWithValidIds],
    });

    const result = await handleCoverageOverviewRequest({
      params: {},
      deps: { rulesClient: rulesClientMock.create() },
    });

    expect(result.invalid_mitre_ids['rule-valid-id']).toBeUndefined();
  });

  it('adds rules with no MITRE threat to unmapped_rule_ids but not invalid_mitre_ids', async () => {
    const unmappedRule: Rule = {
      id: 'rule-unmapped-id',
      name: 'Unmapped Rule',
      enabled: false,
      params: {},
    } as unknown as Rule;

    (findRules as jest.Mock).mockResolvedValueOnce({
      total: 1,
      page: 1,
      perPage: 10000,
      data: [unmappedRule],
    });

    const result = await handleCoverageOverviewRequest({
      params: {},
      deps: { rulesClient: rulesClientMock.create() },
    });

    expect(result.unmapped_rule_ids).toContain('rule-unmapped-id');
    expect(result.invalid_mitre_ids['rule-unmapped-id']).toBeUndefined();
  });

  it('returns a normal coverage response with no invalid_mitre_ids when bucket resolution fails', async () => {
    const ruleWithMitreIds: Rule = {
      id: 'rule-with-mitre',
      name: 'Some Rule',
      enabled: true,
      params: {
        threat: [
          {
            framework: 'MITRE ATT&CK',
            tactic: {
              id: VALID_TACTIC_ID,
              name: 'Defense Evasion',
              reference: 'https://attack.mitre.org/tactics/TA0005/',
            },
            technique: [],
          },
        ],
      },
    } as unknown as Rule;

    (findRules as jest.Mock).mockResolvedValueOnce({
      total: 1,
      page: 1,
      perPage: 10000,
      data: [ruleWithMitreIds],
    });

    const failingList = jest.fn().mockRejectedValue(new Error('SO unavailable'));
    const mitreDataClient: MitreAttackDataClient = {
      list: failingList,
      getById: jest.fn(),
      getStatus: jest.fn().mockReturnValue({ status: 'ready' }),
    };

    const result = await handleCoverageOverviewRequest({
      params: {},
      deps: { rulesClient: rulesClientMock.create(), mitreDataClient },
    });

    // The rule should be present in rules_data and coverage, but invalid-ID
    // detection is skipped entirely when bucket resolution fails.
    expect(result.rules_data['rule-with-mitre']).toBeDefined();
    expect(result.invalid_mitre_ids).toEqual({});
  });

  it('returns a normal coverage response with no invalid_mitre_ids when managed buckets are empty (population not yet complete)', async () => {
    const ruleWithMitre: Rule = {
      id: 'rule-with-mitre',
      name: 'Some Rule',
      enabled: true,
      params: {
        threat: [
          {
            framework: 'MITRE ATT&CK',
            tactic: {
              id: VALID_TACTIC_ID,
              name: 'Defense Evasion',
              reference: 'https://attack.mitre.org/tactics/TA0005/',
            },
            technique: [],
          },
        ],
      },
    } as unknown as Rule;

    (findRules as jest.Mock).mockResolvedValueOnce({
      total: 1,
      page: 1,
      perPage: 10000,
      data: [ruleWithMitre],
    });

    // Simulates the state where the managed SO has not yet been populated.
    const emptyList = jest
      .fn()
      .mockRejectedValue(new MitreDataUnavailableError('population_failed'));
    const mitreDataClient: MitreAttackDataClient = {
      list: emptyList,
      getById: jest.fn(),
      getStatus: jest.fn().mockReturnValue({ status: 'ready' }),
    };

    const result = await handleCoverageOverviewRequest({
      params: {},
      deps: { rulesClient: rulesClientMock.create(), mitreDataClient },
    });

    // Rule must still appear in rules_data and coverage; invalid-ID detection is
    // skipped entirely so no false positives appear in invalid_mitre_ids.
    expect(result.rules_data['rule-with-mitre']).toBeDefined();
    expect(result.invalid_mitre_ids).toEqual({});
  });

  it('skips invalid-ID detection when MITRE data is degraded, avoiding false positives from partial data', async () => {
    const ruleWithMitre: Rule = {
      id: 'rule-with-mitre',
      name: 'Some Rule',
      enabled: true,
      params: {
        threat: [
          {
            framework: 'MITRE ATT&CK',
            tactic: {
              id: VALID_TACTIC_ID,
              name: 'Defense Evasion',
              reference: 'https://attack.mitre.org/tactics/TA0005/',
            },
            technique: [
              {
                id: 'T1059',
                name: 'Command and Scripting Interpreter',
                reference: 'https://attack.mitre.org/techniques/T1059/',
              },
            ],
          },
        ],
      },
    } as unknown as Rule;

    (findRules as jest.Mock).mockResolvedValueOnce({
      total: 1,
      page: 1,
      perPage: 10000,
      data: [ruleWithMitre],
    });

    // Partial data: T1059 is missing, which would be flagged as invalid if validated.
    const partialBuckets = makeManagedBuckets(
      buildValidMitreIdsFromBuckets({
        tactics: [{ id: VALID_TACTIC_ID }],
        techniques: [{ id: 'T1566' }],
        subtechniques: [],
      })
    );
    const mitreDataClient: MitreAttackDataClient = {
      list: jest.fn().mockResolvedValue(partialBuckets),
      getById: jest.fn(),
      getStatus: jest.fn().mockReturnValue({ status: 'degraded' }),
    };

    const result = await handleCoverageOverviewRequest({
      params: {},
      deps: { rulesClient: rulesClientMock.create(), mitreDataClient },
    });

    expect(result.rules_data['rule-with-mitre']).toBeDefined();
    expect(result.invalid_mitre_ids).toEqual({});
  });

  it('skips invalid-ID detection when MITRE data turns degraded during the read (failed before, degraded after)', async () => {
    const ruleWithMitre: Rule = {
      id: 'rule-with-mitre',
      name: 'Some Rule',
      enabled: true,
      params: {
        threat: [
          {
            framework: 'MITRE ATT&CK',
            tactic: {
              id: VALID_TACTIC_ID,
              name: 'Defense Evasion',
              reference: 'https://attack.mitre.org/tactics/TA0005/',
            },
            technique: [
              {
                id: 'T1059',
                name: 'Command and Scripting Interpreter',
                reference: 'https://attack.mitre.org/techniques/T1059/',
              },
            ],
          },
        ],
      },
    } as unknown as Rule;

    (findRules as jest.Mock).mockResolvedValueOnce({
      total: 1,
      page: 1,
      perPage: 10000,
      data: [ruleWithMitre],
    });

    // Partial data: T1059 is missing, which would be flagged as invalid if validated.
    const partialBuckets = makeManagedBuckets(
      buildValidMitreIdsFromBuckets({
        tactics: [{ id: VALID_TACTIC_ID }],
        techniques: [{ id: 'T1566' }],
        subtechniques: [],
      })
    );
    const mitreDataClient: MitreAttackDataClient = {
      list: jest.fn().mockResolvedValue(partialBuckets),
      getById: jest.fn(),
      getStatus: jest
        .fn()
        .mockReturnValueOnce({ status: 'failed' })
        .mockReturnValueOnce({ status: 'degraded' }),
    };

    const result = await handleCoverageOverviewRequest({
      params: {},
      deps: { rulesClient: rulesClientMock.create(), mitreDataClient },
    });

    expect(result.rules_data['rule-with-mitre']).toBeDefined();
    expect(result.invalid_mitre_ids).toEqual({});
  });

  it('sources MITRE data from the managed client when mitreDataClient is provided', async () => {
    const validIdSets: ValidMitreIdSets = buildValidMitreIdsFromBuckets({
      tactics: [{ id: VALID_TACTIC_ID }],
      techniques: [{ id: VALID_TECHNIQUE_ID }],
      subtechniques: [],
    });

    const managedBuckets = makeManagedBuckets(validIdSets);
    const mockList = jest.fn().mockResolvedValue(managedBuckets);
    const mitreDataClient: MitreAttackDataClient = {
      list: mockList,
      getById: jest.fn(),
      getStatus: jest.fn().mockReturnValue({ status: 'ready' }),
    };

    const ruleWithBogusIds: Rule = {
      id: 'rule-bogus',
      name: 'Bogus',
      enabled: true,
      params: {
        threat: [
          {
            framework: 'MITRE ATT&CK',
            tactic: {
              id: BOGUS_TACTIC_ID,
              name: 'Fake',
              reference: 'https://attack.mitre.org/tactics/TA9999/',
            },
            technique: [],
          },
        ],
      },
    } as unknown as Rule;

    const ruleWithValidIds: Rule = {
      id: 'rule-valid',
      name: 'Valid',
      enabled: true,
      params: {
        threat: [
          {
            framework: 'MITRE ATT&CK',
            tactic: {
              id: VALID_TACTIC_ID,
              name: 'Defense Evasion',
              reference: 'https://attack.mitre.org/tactics/TA0005/',
            },
            technique: [
              {
                id: VALID_TECHNIQUE_ID,
                name: 'Abuse Elevation Control Mechanism',
                reference: 'https://attack.mitre.org/techniques/T1548/',
              },
            ],
          },
        ],
      },
    } as unknown as Rule;

    (findRules as jest.Mock).mockResolvedValueOnce({
      total: 2,
      page: 1,
      perPage: 10000,
      data: [ruleWithBogusIds, ruleWithValidIds],
    });

    const result = await handleCoverageOverviewRequest({
      params: {},
      deps: { rulesClient: rulesClientMock.create(), mitreDataClient },
    });

    // No fetched rule references ATLAS, so only the enterprise framework is resolved.
    expect(mockList).toHaveBeenCalledTimes(1);
    expect(mockList).toHaveBeenCalledWith({ framework: 'enterprise' });

    // Bogus tactic not in the managed buckets → invalid.
    expect(result.invalid_mitre_ids['rule-bogus']).toEqual({
      enterprise: expect.arrayContaining([BOGUS_TACTIC_ID]),
    });

    // Valid IDs are in the managed buckets → not invalid.
    expect(result.invalid_mitre_ids['rule-valid']).toBeUndefined();
  });

  describe('MITRE ATLAS', () => {
    const ATLAS_TACTIC_ID = 'AML.TA0000';
    const ATLAS_TECHNIQUE_ID = 'AML.T0044';
    const ATLAS_SUBTECHNIQUE_ID = 'AML.T0024.002';

    const makeAtlasThreat = (techniqueId = ATLAS_TECHNIQUE_ID) => ({
      framework: 'MITRE ATLAS',
      tactic: {
        id: ATLAS_TACTIC_ID,
        name: 'Reconnaissance',
        reference: 'https://atlas.mitre.org/tactics/AML.TA0000',
      },
      technique: [
        {
          id: techniqueId,
          name: 'Full ML Model Access',
          reference: `https://atlas.mitre.org/techniques/${techniqueId}`,
          subtechnique: [
            {
              id: ATLAS_SUBTECHNIQUE_ID,
              name: 'Extract ML Model',
              reference: `https://atlas.mitre.org/techniques/${ATLAS_SUBTECHNIQUE_ID}`,
            },
          ],
        },
      ],
    });

    const makeAttackThreat = () => ({
      framework: 'MITRE ATT&CK',
      tactic: {
        id: VALID_TACTIC_ID,
        name: 'Defense Evasion',
        reference: 'https://attack.mitre.org/tactics/TA0005/',
      },
      technique: [
        {
          id: VALID_TECHNIQUE_ID,
          name: 'Abuse Elevation Control Mechanism',
          reference: 'https://attack.mitre.org/techniques/T1548/',
        },
      ],
    });

    const makeRule = (id: string, threat: unknown[]): Rule =>
      ({ id, name: id, enabled: true, params: { threat } }) as unknown as Rule;

    const enterpriseBuckets = {
      framework: 'enterprise' as const,
      tactics: [{ id: VALID_TACTIC_ID }],
      techniques: [{ id: VALID_TECHNIQUE_ID }],
      subtechniques: [],
    };
    const atlasBuckets = {
      framework: 'atlas' as const,
      tactics: [{ id: ATLAS_TACTIC_ID }],
      techniques: [{ id: ATLAS_TECHNIQUE_ID }],
      subtechniques: [{ id: ATLAS_SUBTECHNIQUE_ID }],
    };

    const makeClient = (atlasAvailable: boolean): MitreAttackDataClient => ({
      list: jest.fn().mockImplementation(async ({ framework }: { framework?: string } = {}) => {
        if (framework === 'atlas') {
          if (!atlasAvailable) {
            throw new Error('atlas unavailable');
          }
          return atlasBuckets;
        }
        return enterpriseBuckets;
      }),
      getById: jest.fn(),
      getStatus: jest.fn().mockReturnValue({ status: 'ready' }),
    });

    const run = async (rules: Rule[], mitreDataClient: MitreAttackDataClient) => {
      (findRules as jest.Mock).mockResolvedValueOnce({
        total: rules.length,
        page: 1,
        perPage: 10000,
        data: rules,
      });
      return handleCoverageOverviewRequest({
        params: {},
        deps: { rulesClient: rulesClientMock.create(), mitreDataClient },
      });
    };

    it('includes ATLAS ids in coverage and does not count an ATLAS-only rule as unmapped', async () => {
      const result = await run([makeRule('rule-atlas', [makeAtlasThreat()])], makeClient(true));

      expect(result.coverage[ATLAS_TACTIC_ID]).toEqual(['rule-atlas']);
      expect(result.coverage[ATLAS_TECHNIQUE_ID]).toEqual(['rule-atlas']);
      expect(result.coverage[ATLAS_SUBTECHNIQUE_ID]).toEqual(['rule-atlas']);
      expect(result.unmapped_rule_ids).toEqual([]);
      expect(result.rules_data['rule-atlas']).toBeDefined();
    });

    it('counts a rule with no recognized framework as unmapped', async () => {
      const result = await run(
        [makeRule('rule-mobile', [{ ...makeAttackThreat(), framework: 'MITRE Mobile' }])],
        makeClient(true)
      );

      expect(result.coverage).toEqual({});
      expect(result.unmapped_rule_ids).toEqual(['rule-mobile']);
    });

    it('does not count ids whose prefix belongs to another framework than the entry label', async () => {
      const mislabelled = {
        ...makeAtlasThreat(),
        tactic: { ...makeAtlasThreat().tactic, id: VALID_TACTIC_ID },
        technique: [{ ...makeAtlasThreat().technique[0], id: 'T1059', subtechnique: [] }],
      };
      const result = await run([makeRule('rule-mislabelled', [mislabelled])], makeClient(true));

      expect(result.coverage).toEqual({});
      expect(result.unmapped_rule_ids).toEqual(['rule-mislabelled']);
    });

    it('does not count an AML id labelled as Enterprise in coverage', async () => {
      const mislabelled = { ...makeAttackThreat(), technique: [{ id: 'AML.T0044', name: 'x' }] };
      const result = await run([makeRule('rule-mislabelled', [mislabelled])], makeClient(true));

      expect(result.coverage['AML.T0044']).toBeUndefined();
      expect(result.coverage[VALID_TACTIC_ID]).toEqual(['rule-mislabelled']);
      expect(result.invalid_mitre_ids['rule-mislabelled']).toEqual({
        enterprise: ['AML.T0044'],
      });
    });

    it('flags only ATLAS ids missing from the atlas buckets', async () => {
      const result = await run(
        [
          makeRule('rule-valid', [makeAtlasThreat()]),
          makeRule('rule-bogus', [makeAtlasThreat('AML.T9999')]),
        ],
        makeClient(true)
      );

      expect(result.invalid_mitre_ids['rule-valid']).toBeUndefined();
      expect(result.invalid_mitre_ids['rule-bogus']).toEqual({
        atlas: ['AML.T9999'],
      });
    });

    it('does not flag ATLAS ids when atlas buckets are unavailable but still flags bogus ATT&CK ids', async () => {
      const bogusAttack = {
        ...makeAttackThreat(),
        technique: [{ ...makeAttackThreat().technique[0], id: BOGUS_TECHNIQUE_ID }],
      };
      const result = await run(
        [
          makeRule('rule-atlas', [makeAtlasThreat('AML.T9999')]),
          makeRule('rule-attack', [bogusAttack]),
        ],
        makeClient(false)
      );

      expect(result.invalid_mitre_ids['rule-atlas']).toBeUndefined();
      expect(result.invalid_mitre_ids['rule-attack']).toEqual({
        enterprise: [BOGUS_TECHNIQUE_ID],
      });
    });

    it('lists a rule with both frameworks under both id sets and not as unmapped', async () => {
      const result = await run(
        [makeRule('rule-both', [makeAttackThreat(), makeAtlasThreat()])],
        makeClient(true)
      );

      expect(result.coverage[VALID_TACTIC_ID]).toEqual(['rule-both']);
      expect(result.coverage[VALID_TECHNIQUE_ID]).toEqual(['rule-both']);
      expect(result.coverage[ATLAS_TACTIC_ID]).toEqual(['rule-both']);
      expect(result.coverage[ATLAS_TECHNIQUE_ID]).toEqual(['rule-both']);
      expect(result.unmapped_rule_ids).toEqual([]);
      expect(result.invalid_mitre_ids).toEqual({});
    });

    it('resolves only enterprise buckets when no fetched rule references ATLAS', async () => {
      const client = makeClient(true);
      await run([makeRule('rule-attack', [makeAttackThreat()])], client);

      expect(client.list).toHaveBeenCalledTimes(1);
      expect(client.list).toHaveBeenCalledWith({ framework: 'enterprise' });
    });

    it('resolves enterprise and atlas buckets when a fetched rule references ATLAS', async () => {
      const client = makeClient(true);
      await run([makeRule('rule-atlas', [makeAtlasThreat()])], client);

      expect(client.list).toHaveBeenCalledTimes(2);
      expect(client.list).toHaveBeenCalledWith({ framework: 'enterprise' });
      expect(client.list).toHaveBeenCalledWith({ framework: 'atlas' });
    });
  });
  describe('MITRE ATT&CK for ICS', () => {
    const ICS_TACTIC_ID = 'TA0100';
    const ICS_TECHNIQUE_ID = 'T0800';
    const ICS_T1XXX_TECHNIQUE_ID = 'T1701';
    const ICS_SUBTECHNIQUE_ID = 'T1691.001';

    const makeIcsThreat = (techniqueId = ICS_TECHNIQUE_ID) => ({
      framework: 'MITRE ATT&CK ICS',
      tactic: {
        id: ICS_TACTIC_ID,
        name: 'Collection',
        reference: 'https://attack.mitre.org/tactics/TA0100/',
      },
      technique: [
        {
          id: techniqueId,
          name: 'ICS technique',
          reference: `https://attack.mitre.org/techniques/${techniqueId}/`,
          subtechnique: [
            {
              id: ICS_SUBTECHNIQUE_ID,
              name: 'ICS subtechnique',
              reference: 'https://attack.mitre.org/techniques/T1691/001/',
            },
          ],
        },
      ],
    });

    const makeAttackThreat = (techniqueId = VALID_TECHNIQUE_ID) => ({
      framework: 'MITRE ATT&CK',
      tactic: {
        id: VALID_TACTIC_ID,
        name: 'Defense Evasion',
        reference: 'https://attack.mitre.org/tactics/TA0005/',
      },
      technique: [
        {
          id: techniqueId,
          name: 'Technique',
          reference: `https://attack.mitre.org/techniques/${techniqueId}/`,
        },
      ],
    });

    const makeRule = (id: string, threat: unknown[]): Rule =>
      ({ id, name: id, enabled: true, params: { threat } }) as unknown as Rule;

    const enterpriseBuckets = {
      framework: 'enterprise' as const,
      tactics: [{ id: VALID_TACTIC_ID }],
      techniques: [{ id: VALID_TECHNIQUE_ID }, { id: 'T1059' }],
      subtechniques: [],
    };
    const icsBuckets = {
      framework: 'ics' as const,
      tactics: [{ id: ICS_TACTIC_ID }],
      techniques: [{ id: ICS_TECHNIQUE_ID }, { id: ICS_T1XXX_TECHNIQUE_ID }, { id: 'T1691' }],
      subtechniques: [{ id: ICS_SUBTECHNIQUE_ID }],
    };

    const makeClient = (icsAvailable: boolean): MitreAttackDataClient => ({
      list: jest.fn().mockImplementation(async ({ framework }: { framework?: string } = {}) => {
        if (framework === 'ics') {
          if (!icsAvailable) {
            throw new Error('ics unavailable');
          }
          return icsBuckets;
        }
        return enterpriseBuckets;
      }),
      getById: jest.fn(),
      getStatus: jest.fn().mockReturnValue({ status: 'ready' }),
    });

    const run = async (rules: Rule[], mitreDataClient: MitreAttackDataClient) => {
      (findRules as jest.Mock).mockResolvedValueOnce({
        total: rules.length,
        page: 1,
        perPage: 10000,
        data: rules,
      });
      return handleCoverageOverviewRequest({
        params: {},
        deps: { rulesClient: rulesClientMock.create(), mitreDataClient },
      });
    };

    it('includes ICS ids in coverage and does not count an ICS-only rule as unmapped', async () => {
      const result = await run([makeRule('rule-ics', [makeIcsThreat()])], makeClient(true));

      expect(result.coverage[ICS_TACTIC_ID]).toEqual(['rule-ics']);
      expect(result.coverage[ICS_TECHNIQUE_ID]).toEqual(['rule-ics']);
      expect(result.coverage[ICS_SUBTECHNIQUE_ID]).toEqual(['rule-ics']);
      expect(result.unmapped_rule_ids).toEqual([]);
      expect(result.invalid_mitre_ids).toEqual({});
    });

    it('accepts a T1xxx id that is a member of the ICS framework', async () => {
      const result = await run(
        [makeRule('rule-ics', [makeIcsThreat(ICS_T1XXX_TECHNIQUE_ID)])],
        makeClient(true)
      );

      expect(result.coverage[ICS_T1XXX_TECHNIQUE_ID]).toEqual(['rule-ics']);
      expect(result.invalid_mitre_ids).toEqual({});
    });

    it('validates the same id separately per framework', async () => {
      // T1701 is valid under ICS but not in the Enterprise buckets of this fixture.
      const result = await run(
        [
          makeRule('rule-both', [
            makeAttackThreat(ICS_T1XXX_TECHNIQUE_ID),
            makeIcsThreat(ICS_T1XXX_TECHNIQUE_ID),
          ]),
        ],
        makeClient(true)
      );

      expect(result.invalid_mitre_ids['rule-both']).toEqual({
        enterprise: [ICS_T1XXX_TECHNIQUE_ID],
      });
      expect(result.coverage[ICS_T1XXX_TECHNIQUE_ID]).toEqual(['rule-both']);
    });

    it('reports an ICS-labelled bogus id under invalid_mitre_ids.ics and does not mark the rule unmapped', async () => {
      const result = await run([makeRule('rule-ics', [makeIcsThreat('T9999')])], makeClient(true));

      expect(result.invalid_mitre_ids['rule-ics']).toEqual({ ics: ['T9999'] });
      expect(result.coverage.T9999).toEqual(['rule-ics']);
      expect(result.unmapped_rule_ids).toEqual([]);
    });

    it('does not flag ICS ids when ics buckets are unavailable', async () => {
      const result = await run([makeRule('rule-ics', [makeIcsThreat('T9999')])], makeClient(false));

      expect(result.invalid_mitre_ids).toEqual({});
      expect(result.unmapped_rule_ids).toEqual([]);
    });

    it('resolves ics buckets when a fetched rule references ICS', async () => {
      const client = makeClient(true);
      await run([makeRule('rule-ics', [makeIcsThreat()])], client);

      expect(client.list).toHaveBeenCalledWith({ framework: 'enterprise' });
      expect(client.list).toHaveBeenCalledWith({ framework: 'ics' });
    });
  });
});

function generateRules(count: number): Rule[] {
  const result: Rule[] = [];

  for (let i = 1; i <= count; ++i) {
    result.push({
      name: `rule ${i}`,
      enabled: false,
      params: {},
    } as Rule);
  }

  return result;
}
