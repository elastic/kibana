/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/api';
import {
  ALERTING_V2_RULES_READ_ROLE,
  apiTest,
  buildCreateRuleData,
  buildRuleTemplateData,
  buildV1RuleTemplateAttributes,
  getFindRuleTemplatesUrl,
  NO_ACCESS_ROLE,
  RULE_TEMPLATE_PER_PAGE_MAX,
  RULE_TEMPLATE_TAGS_MAX_COUNT,
  testData,
} from '../fixtures';

const getTemplateNames = (items: Array<{ rule: { metadata: { name: string } } }>) =>
  items.map((template) => template.rule.metadata.name);

const compareCodePoints = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/*
 * Rule templates are installed by Fleet packages, so the specs seed the saved
 * objects directly rather than going through a write API.
 */
apiTest.describe('Find rule templates API', { tag: testData.API_ENGINE_TAG }, () => {
  let adminHeaders: Record<string, string>;

  apiTest.beforeAll(async ({ samlAuth }) => {
    const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
    adminHeaders = { ...cookieHeader, ...testData.COMMON_HEADERS };
  });

  apiTest.beforeEach(async ({ apiServices }) => {
    await apiServices.alertingV2.ruleTemplates.cleanUp();
    await apiServices.alertingV2.rules.cleanUp();
  });

  apiTest.afterAll(async ({ apiServices }) => {
    await apiServices.alertingV2.ruleTemplates.cleanUp();
    await apiServices.alertingV2.rules.cleanUp();
  });

  apiTest(
    'should return the installed v2 templates with their create-rule payload',
    async ({ apiClient, apiServices }) => {
      const baseline = await apiClient.get(getFindRuleTemplatesUrl(), { headers: adminHeaders });
      expect(baseline).toHaveStatusCode(200);
      const baselineTotal: number = baseline.body.total;

      const rule = buildCreateRuleData({
        metadata: {
          name: 'nginx-error-rate',
          description: 'Alerts on the share of 5xx responses',
          tags: ['nginx'],
        },
      });
      await apiServices.alertingV2.ruleTemplates.create({
        id: 'nginx-error-rate',
        attributes: { engine: 'v2', rule },
      });

      const response = await apiClient.get(getFindRuleTemplatesUrl(), { headers: adminHeaders });

      expect(response).toHaveStatusCode(200);
      expect(response.body).toMatchObject({ total: baselineTotal + 1, page: 1, per_page: 20 });
      expect(response.body.items).toHaveLength(Math.min(baselineTotal + 1, 20));
      const created = response.body.items.find(
        (item: { id: string }) => item.id === 'nginx-error-rate'
      );
      expect(created).toMatchObject({ id: 'nginx-error-rate', engine: 'v2', rule });
    }
  );

  apiTest(
    'rule_count: should count the rules created from each template',
    async ({ apiClient, apiServices }) => {
      const seededIds = ['a-template', 'b-template', 'unused-template'];
      for (const id of seededIds) {
        await apiServices.alertingV2.ruleTemplates.create({
          id,
          attributes: buildRuleTemplateData({ metadata: { name: id } }),
        });
      }

      const getRuleCounts = async () => {
        const response = await apiClient.get(
          getFindRuleTemplatesUrl({ per_page: RULE_TEMPLATE_PER_PAGE_MAX }),
          { headers: adminHeaders }
        );
        expect(response).toHaveStatusCode(200);
        const items: Array<{ id: string; rule_count: number }> = response.body.items;
        return Object.fromEntries(
          items
            .filter(({ id }) => seededIds.includes(id))
            .map(({ id, rule_count: ruleCount }) => [id, ruleCount])
        );
      };

      await apiTest.step('is 0 while no rule was created from the templates', async () => {
        expect(await getRuleCounts()).toStrictEqual({
          'a-template': 0,
          'b-template': 0,
          'unused-template': 0,
        });
      });

      await apiTest.step('counts every rule installed from a template', async () => {
        const installs = [
          { templateId: 'a-template', name: 'rule-from-a-1' },
          { templateId: 'a-template', name: 'rule-from-a-2' },
          { templateId: 'b-template', name: 'rule-from-b-1' },
        ];
        for (const { templateId, name } of installs) {
          await apiServices.alertingV2.ruleTemplates.install(
            templateId,
            buildCreateRuleData({ metadata: { name } })
          );
        }

        expect(await getRuleCounts()).toStrictEqual({
          'a-template': 2,
          'b-template': 1,
          'unused-template': 0,
        });
      });

      await apiTest.step('ignores rules that were not created from a template', async () => {
        await apiServices.alertingV2.rules.create(
          buildCreateRuleData({ metadata: { name: 'standalone-rule' } })
        );

        expect(await getRuleCounts()).toStrictEqual({
          'a-template': 2,
          'b-template': 1,
          'unused-template': 0,
        });
      });
    }
  );

  apiTest(
    'should exclude templates that do not belong to the v2 engine',
    async ({ apiClient, apiServices }) => {
      const baseline = await apiClient.get(
        getFindRuleTemplatesUrl({ per_page: RULE_TEMPLATE_PER_PAGE_MAX }),
        { headers: adminHeaders }
      );
      expect(baseline).toHaveStatusCode(200);
      const baselineTotal: number = baseline.body.total;

      await apiServices.alertingV2.ruleTemplates.create({
        id: 'v2-template',
        attributes: buildRuleTemplateData({ metadata: { name: 'v2-template' } }),
      });
      await apiServices.alertingV2.ruleTemplates.create({
        id: 'legacy-template',
        attributes: buildV1RuleTemplateAttributes({ name: 'legacy-template' }),
      });
      await apiServices.alertingV2.ruleTemplates.create({
        id: 'explicit-v1-template',
        attributes: buildV1RuleTemplateAttributes({
          name: 'explicit-v1-template',
          engine: 'v1',
        }),
      });

      const response = await apiClient.get(
        getFindRuleTemplatesUrl({ per_page: RULE_TEMPLATE_PER_PAGE_MAX }),
        { headers: adminHeaders }
      );

      expect(response).toHaveStatusCode(200);
      expect(response.body.total).toBe(baselineTotal + 1);
      const names = getTemplateNames(response.body.items);
      expect(names).toContain('v2-template');
      expect(names).not.toContain('legacy-template');
      expect(names).not.toContain('explicit-v1-template');
    }
  );

  apiTest('search: should match on the template name', async ({ apiClient, apiServices }) => {
    for (const name of ['HighCpuTemplate', 'DiskUsageTemplate']) {
      await apiServices.alertingV2.ruleTemplates.create({
        id: name,
        attributes: buildRuleTemplateData({ metadata: { name } }),
      });
    }

    const response = await apiClient.get(getFindRuleTemplatesUrl({ search: 'HighCpu' }), {
      headers: adminHeaders,
    });

    expect(response).toHaveStatusCode(200);
    expect(getTemplateNames(response.body.items)).toStrictEqual(['HighCpuTemplate']);
  });

  apiTest(
    'search: should match on the template description',
    async ({ apiClient, apiServices }) => {
      const templates = [
        { name: 'memory-template', description: 'Monitors memory pressure on production hosts' },
        { name: 'network-template', description: 'Tracks network latency' },
      ];

      for (const { name, description } of templates) {
        await apiServices.alertingV2.ruleTemplates.create({
          id: name,
          attributes: buildRuleTemplateData({ metadata: { name, description } }),
        });
      }

      const response = await apiClient.get(getFindRuleTemplatesUrl({ search: 'memory' }), {
        headers: adminHeaders,
      });

      expect(response).toHaveStatusCode(200);
      expect(getTemplateNames(response.body.items)).toStrictEqual(['memory-template']);
    }
  );

  apiTest(
    'search: should return an empty page when nothing matches',
    async ({ apiClient, apiServices }) => {
      await apiServices.alertingV2.ruleTemplates.create({
        id: 'some-template',
        attributes: buildRuleTemplateData({ metadata: { name: 'some-template' } }),
      });

      const response = await apiClient.get(getFindRuleTemplatesUrl({ search: 'nonexistent' }), {
        headers: adminHeaders,
      });

      expect(response).toHaveStatusCode(200);
      expect(response.body.items).toHaveLength(0);
      expect(response.body.total).toBe(0);
    }
  );

  apiTest(
    'tags: should return only templates carrying the tag',
    async ({ apiClient, apiServices }) => {
      await apiServices.alertingV2.ruleTemplates.create({
        id: 'prod-template',
        attributes: buildRuleTemplateData({
          metadata: { name: 'prod-template', tags: ['production', 'cpu'] },
        }),
      });
      await apiServices.alertingV2.ruleTemplates.create({
        id: 'dev-template',
        attributes: buildRuleTemplateData({
          metadata: { name: 'dev-template', tags: ['development'] },
        }),
      });

      const response = await apiClient.get(getFindRuleTemplatesUrl({ tags: 'production' }), {
        headers: adminHeaders,
      });

      expect(response).toHaveStatusCode(200);
      expect(getTemplateNames(response.body.items)).toStrictEqual(['prod-template']);
    }
  );

  apiTest(
    'tags: should OR repeated tag parameters together',
    async ({ apiClient, apiServices }) => {
      const templates = [
        { name: 'a-template', tags: ['production'] },
        { name: 'b-template', tags: ['staging'] },
        { name: 'c-template', tags: ['development'] },
      ];

      for (const { name, tags: templateTags } of templates) {
        await apiServices.alertingV2.ruleTemplates.create({
          id: name,
          attributes: buildRuleTemplateData({ metadata: { name, tags: templateTags } }),
        });
      }

      const response = await apiClient.get(
        getFindRuleTemplatesUrl({ tags: ['production', 'staging'] }),
        { headers: adminHeaders }
      );

      expect(response).toHaveStatusCode(200);
      expect(getTemplateNames(response.body.items)).toStrictEqual(['a-template', 'b-template']);
    }
  );

  apiTest(
    'tags: should exclude templates carrying excluded tags',
    async ({ apiClient, apiServices }) => {
      const templates = [
        { name: 'production-template', tags: ['production'] },
        { name: 'deprecated-production-template', tags: ['production', 'deprecated'] },
        { name: 'development-template', tags: ['development'] },
      ];

      for (const { name, tags: templateTags } of templates) {
        await apiServices.alertingV2.ruleTemplates.create({
          id: name,
          attributes: buildRuleTemplateData({ metadata: { name, tags: templateTags } }),
        });
      }

      const response = await apiClient.get(
        getFindRuleTemplatesUrl({ tags: 'production', excluded_tags: 'deprecated' }),
        { headers: adminHeaders }
      );

      expect(response).toHaveStatusCode(200);
      expect(getTemplateNames(response.body.items)).toStrictEqual(['production-template']);
    }
  );

  apiTest(
    'pagination: should slice results and report the total across pages',
    async ({ apiClient, apiServices }) => {
      const seededNames = Array.from({ length: 5 }, (_, i) => `paginated-template-${i}`);
      for (const name of seededNames) {
        await apiServices.alertingV2.ruleTemplates.create({
          id: name,
          attributes: buildRuleTemplateData({ metadata: { name } }),
        });
      }

      const fullResponse = await apiClient.get(
        getFindRuleTemplatesUrl({ per_page: RULE_TEMPLATE_PER_PAGE_MAX }),
        { headers: adminHeaders }
      );
      expect(fullResponse).toHaveStatusCode(200);
      const allNames = getTemplateNames(fullResponse.body.items);
      expect(allNames).toStrictEqual(expect.arrayContaining(seededNames));
      const total = allNames.length;
      const lastPage = Math.ceil(total / 2);

      await apiTest.step('first page returns the first slice', async () => {
        const response = await apiClient.get(getFindRuleTemplatesUrl({ page: 1, per_page: 2 }), {
          headers: adminHeaders,
        });

        expect(response).toHaveStatusCode(200);
        expect(response.body).toMatchObject({ page: 1, per_page: 2, total });
        expect(getTemplateNames(response.body.items)).toStrictEqual(allNames.slice(0, 2));
      });

      await apiTest.step('last page returns the remaining items', async () => {
        const response = await apiClient.get(
          getFindRuleTemplatesUrl({ page: lastPage, per_page: 2 }),
          { headers: adminHeaders }
        );

        expect(response).toHaveStatusCode(200);
        expect(response.body).toMatchObject({ page: lastPage, per_page: 2, total });
        expect(getTemplateNames(response.body.items)).toStrictEqual(
          allNames.slice((lastPage - 1) * 2)
        );
      });
    }
  );

  apiTest('sort: should sort by name ascending by default', async ({ apiClient, apiServices }) => {
    const seededNames = ['c-template', 'a-template', 'b-template'];
    for (const name of seededNames) {
      await apiServices.alertingV2.ruleTemplates.create({
        id: name,
        attributes: buildRuleTemplateData({ metadata: { name } }),
      });
    }

    const response = await apiClient.get(
      getFindRuleTemplatesUrl({ per_page: RULE_TEMPLATE_PER_PAGE_MAX }),
      { headers: adminHeaders }
    );

    expect(response).toHaveStatusCode(200);
    const names = getTemplateNames(response.body.items);
    expect(names).toStrictEqual([...names].sort(compareCodePoints));
    expect(names.filter((name) => seededNames.includes(name))).toStrictEqual([
      'a-template',
      'b-template',
      'c-template',
    ]);
  });

  apiTest('sort: should sort by name descending', async ({ apiClient, apiServices }) => {
    const seededNames = ['c-template', 'a-template', 'b-template'];
    for (const name of seededNames) {
      await apiServices.alertingV2.ruleTemplates.create({
        id: name,
        attributes: buildRuleTemplateData({ metadata: { name } }),
      });
    }

    const response = await apiClient.get(
      getFindRuleTemplatesUrl({
        sort_field: 'name',
        sort_order: 'desc',
        per_page: RULE_TEMPLATE_PER_PAGE_MAX,
      }),
      { headers: adminHeaders }
    );

    expect(response).toHaveStatusCode(200);
    const names = getTemplateNames(response.body.items);
    expect(names).toStrictEqual([...names].sort((a, b) => compareCodePoints(b, a)));
    expect(names.filter((name) => seededNames.includes(name))).toStrictEqual([
      'c-template',
      'b-template',
      'a-template',
    ]);
  });

  apiTest(
    'should skip a template whose stored payload is no longer valid',
    async ({ apiClient, apiServices }) => {
      const baseline = await apiClient.get(
        getFindRuleTemplatesUrl({ per_page: RULE_TEMPLATE_PER_PAGE_MAX }),
        { headers: adminHeaders }
      );
      expect(baseline).toHaveStatusCode(200);
      const baselineTotal: number = baseline.body.total;

      await apiServices.alertingV2.ruleTemplates.create({
        id: 'valid-template',
        attributes: buildRuleTemplateData({ metadata: { name: 'valid-template' } }),
      });
      // The saved object schema treats `rule` as an opaque bag, so content that
      // drifted from the create-rule schema is only caught when the route parses
      // it. The page must still be served.
      await apiServices.alertingV2.ruleTemplates.create({
        id: 'broken-template',
        attributes: { engine: 'v2', rule: { kind: 'alert' } },
      });

      const response = await apiClient.get(
        getFindRuleTemplatesUrl({ per_page: RULE_TEMPLATE_PER_PAGE_MAX }),
        { headers: adminHeaders }
      );

      expect(response).toHaveStatusCode(200);
      const names = getTemplateNames(response.body.items);
      expect(names).toHaveLength(baselineTotal + 1);
      expect(names).toContain('valid-template');
      expect(response.body.total).toBe(baselineTotal + 2);
    }
  );

  apiTest('validation: should reject per_page above the maximum', async ({ apiClient }) => {
    const response = await apiClient.get(
      getFindRuleTemplatesUrl({ per_page: RULE_TEMPLATE_PER_PAGE_MAX + 1 }),
      { headers: adminHeaders }
    );

    expect(response).toHaveStatusCode(400);
    expect(response.body.code).toBe('BAD_REQUEST');
  });

  apiTest('validation: should reject page values below 1', async ({ apiClient }) => {
    const response = await apiClient.get(getFindRuleTemplatesUrl({ page: 0 }), {
      headers: adminHeaders,
    });

    expect(response).toHaveStatusCode(400);
    expect(response.body.code).toBe('BAD_REQUEST');
  });

  apiTest('validation: should reject unknown sort_field values', async ({ apiClient }) => {
    const response = await apiClient.get(getFindRuleTemplatesUrl({ sort_field: 'created_at' }), {
      headers: adminHeaders,
    });

    expect(response).toHaveStatusCode(400);
    expect(response.body.code).toBe('BAD_REQUEST');
  });

  apiTest(
    'validation: should reject a search that is empty after trimming',
    async ({ apiClient }) => {
      const response = await apiClient.get(getFindRuleTemplatesUrl({ search: '   ' }), {
        headers: adminHeaders,
      });

      expect(response).toHaveStatusCode(400);
      expect(response.body.code).toBe('BAD_REQUEST');
    }
  );

  apiTest('validation: should reject more tags than the maximum', async ({ apiClient }) => {
    const tooManyTags = Array.from(
      { length: RULE_TEMPLATE_TAGS_MAX_COUNT + 1 },
      (_, i) => `tag-${i}`
    );

    const response = await apiClient.get(getFindRuleTemplatesUrl({ tags: tooManyTags }), {
      headers: adminHeaders,
    });

    expect(response).toHaveStatusCode(400);
    expect(response.body.code).toBe('BAD_REQUEST');
  });

  apiTest(
    'authorization: should return 200 for a user with read-only rules privileges',
    async ({ apiClient, apiServices, samlAuth }) => {
      await apiServices.alertingV2.ruleTemplates.create({
        id: 'visible-to-readers',
        attributes: buildRuleTemplateData({ metadata: { name: 'visible-to-readers' } }),
      });

      const { cookieHeader } = await samlAuth.asInteractiveUser(ALERTING_V2_RULES_READ_ROLE);

      const response = await apiClient.get(getFindRuleTemplatesUrl(), {
        headers: { ...cookieHeader, ...testData.COMMON_HEADERS },
      });

      expect(response).toHaveStatusCode(200);
      expect(getTemplateNames(response.body.items)).toContain('visible-to-readers');
    }
  );

  apiTest(
    'authorization: should return 403 for a user without alerting_v2 privileges',
    async ({ apiClient, apiServices, samlAuth }) => {
      await apiServices.alertingV2.ruleTemplates.create({
        id: 'hidden-template',
        attributes: buildRuleTemplateData({ metadata: { name: 'hidden-template' } }),
      });

      const { cookieHeader } = await samlAuth.asInteractiveUser(NO_ACCESS_ROLE);

      const response = await apiClient.get(getFindRuleTemplatesUrl(), {
        headers: { ...cookieHeader, ...testData.COMMON_HEADERS },
      });

      expect(response).toHaveStatusCode(403);
    }
  );
});
