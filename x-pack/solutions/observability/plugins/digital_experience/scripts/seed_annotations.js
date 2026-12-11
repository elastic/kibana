/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/*
 * Seeds demo annotations for checkout-web through the Observability annotations API, placed
 * around the payment outage found in the data: the cluster of failed `POST /api/payment`
 * requests that contains the hero session's failed payment, or the latest cluster in the range.
 *
 *   node x-pack/solutions/observability/plugins/digital_experience/scripts/seed_annotations.js \
 *     --es http://elastic:changeme@localhost:9200 --kibana http://elastic:changeme@localhost:5602
 *
 * Options: --service (default checkout-web), --hours (how far back to look, default 6),
 * --hero-session (default c0ffee00-0000-4000-a000-000000000001), --dry-run.
 * Annotations made by an earlier run carry the tag `digital-experience-seed` and are replaced.
 */

const SEED_TAG = 'digital-experience-seed';
const SOURCE_TAG = 'digital-experience';
const MINUTE_MS = 60_000;
/** Failures further apart than this belong to different outages. */
const CLUSTER_GAP_MS = 4 * MINUTE_MS;

const args = (() => {
  const parsed = {
    es: 'http://elastic:changeme@localhost:9200',
    kibana: 'http://elastic:changeme@localhost:5602',
    service: 'checkout-web',
    hours: 6,
    heroSession: 'c0ffee00-0000-4000-a000-000000000001',
    dryRun: false,
  };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (key === '--dry-run') parsed.dryRun = true;
    else if (key === '--es') parsed.es = argv[++i];
    else if (key === '--kibana') parsed.kibana = argv[++i];
    else if (key === '--service') parsed.service = argv[++i];
    else if (key === '--hours') parsed.hours = Number(argv[++i]);
    else if (key === '--hero-session') parsed.heroSession = argv[++i];
  }
  return parsed;
})();

const withCredentials = (baseUrl) => {
  const url = new URL(baseUrl);
  const headers = { 'content-type': 'application/json', 'kbn-xsrf': 'true' };
  if (url.username) {
    headers.authorization = `Basic ${Buffer.from(
      `${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`
    ).toString('base64')}`;
    url.username = '';
    url.password = '';
  }
  return { base: url.toString().replace(/\/$/, ''), headers };
};

const es = withCredentials(args.es);
const kibana = withCredentials(args.kibana);

const request = async ({ base, headers }, path, init = {}) => {
  const response = await fetch(`${base}${path}`, { headers, ...init });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`${init.method ?? 'GET'} ${path} -> ${response.status} ${text}`);
  }
  return text ? JSON.parse(text) : {};
};

/** Times of the failed payment requests of the application, in epoch milliseconds. */
const failedPaymentTimes = async () => {
  const result = await request(es, '/traces-browser.otel-*/_search', {
    method: 'POST',
    body: JSON.stringify({
      size: 2000,
      _source: false,
      fields: ['@timestamp', 'attributes.session.id'],
      sort: [{ '@timestamp': 'asc' }],
      query: {
        bool: {
          filter: [
            { term: { 'resource.attributes.service.name': args.service } },
            { range: { '@timestamp': { gte: `now-${args.hours}h` } } },
            { range: { 'attributes.http.response.status_code': { gte: 500 } } },
            { wildcard: { 'attributes.url.full': '*/api/payment' } },
          ],
        },
      },
    }),
  });
  return result.hits.hits.map((hit) => ({
    time: Date.parse(hit.fields['@timestamp'][0]),
    sessionId: hit.fields['attributes.session.id']?.[0],
  }));
};

const clusters = (failures) => {
  const result = [];
  for (const { time } of failures) {
    const last = result[result.length - 1];
    if (last && time - last.end <= CLUSTER_GAP_MS) last.end = time;
    else result.push({ start: time, end: time, count: 0 });
    result[result.length - 1].count++;
  }
  return result;
};

const main = async () => {
  const failures = await failedPaymentTimes();
  if (failures.length === 0) {
    throw new Error(`No failed payment request of ${args.service} in the last ${args.hours} hours`);
  }
  const hero = failures.find(({ sessionId }) => sessionId === args.heroSession);
  const found = clusters(failures);
  const outage = hero
    ? found.find(({ start, end }) => start <= hero.time && hero.time <= end)
    : found[found.length - 1];
  if (!outage) {
    throw new Error('The hero session failed outside any cluster of failed payments');
  }
  const outageStart = outage.start - MINUTE_MS;
  const outageEnd = outage.end + MINUTE_MS;

  const annotations = [
    {
      type: 'campaign',
      title: 'Spring Sale email campaign sent',
      message: 'Marketing sends the Spring Sale email to 120k subscribers; traffic to checkout rises.',
      start: outageStart - 45 * MINUTE_MS,
    },
    {
      type: 'deployment',
      title: 'Deployed checkout-web v2.4.1',
      message: 'Release 2.4.1: new payment form and promo code validation.',
      start: outageStart - 20 * MINUTE_MS,
    },
    {
      type: 'outage',
      title: 'Payment provider outage',
      message: `The payment gateway returned 5xx for ${outage.count} requests until the provider recovered.`,
      start: outageStart,
      end: outageEnd,
    },
    {
      type: 'holiday',
      title: 'Winter break begins',
      message: 'Schools close in most of our markets; shopping peaks in the evening.',
      start: outageStart - 120 * MINUTE_MS,
    },
  ];

  const colors = { deployment: ['#6092C0', 'package'], outage: ['#BD271E', 'warning'], campaign: ['#9170B8', 'megaphone'], holiday: ['#54B399', 'calendar'] };
  const body = ({ type, title, message, start, end }) => ({
    '@timestamp': new Date(start).toISOString(),
    message,
    annotation: {
      title,
      type,
      style: {
        color: colors[type][0],
        icon: colors[type][1],
        line: { width: 2, style: 'dashed' },
        ...(end ? { rect: { fill: 'inside' } } : {}),
      },
    },
    ...(end
      ? { event: { start: new Date(start).toISOString(), end: new Date(end).toISOString() } }
      : {}),
    tags: [SOURCE_TAG, SEED_TAG],
    service: { name: args.service },
  });

  console.log(
    `Outage: ${new Date(outageStart).toISOString()} - ${new Date(outageEnd).toISOString()} (${outage.count} failed payments${hero ? ', covers the hero session' : ''})`
  );
  if (args.dryRun) {
    annotations.forEach((annotation) => console.log(JSON.stringify(body(annotation))));
    return;
  }

  const existing = await request(
    kibana,
    `/api/observability/annotation/find?serviceName=${encodeURIComponent(args.service)}&start=now-30d&end=now%2B1d`
  );
  for (const item of existing.items.filter(({ tags = [] }) => tags.includes(SEED_TAG))) {
    await request(kibana, `/api/observability/annotation/${encodeURIComponent(item.id)}`, {
      method: 'DELETE',
    });
  }
  for (const annotation of annotations) {
    const created = await request(kibana, '/api/observability/annotation', {
      method: 'POST',
      body: JSON.stringify(body(annotation)),
    });
    console.log(`Created ${annotation.type}: ${annotation.title} (${created._id})`);
  }
};

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
