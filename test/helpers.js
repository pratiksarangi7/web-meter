import { summarize } from '../src/summarize.js';

const METRIC_AUDITS = {
  fcp: ['first-contentful-paint', 10, 1800],
  lcp: ['largest-contentful-paint', 25, 2500],
  tbt: ['total-blocking-time', 30, 200],
  cls: ['cumulative-layout-shift', 25, 0.1],
  si: ['speed-index', 10, 3400],
};

/** A minimal Lighthouse result. A metric scores 1 at or under its "good" limit, else 0.2. */
export function makeLhr({ values = {}, audits = {}, requests, ...overrides } = {}) {
  const all = { fcp: 1000, lcp: 2000, tbt: 0, cls: 0, si: 1500, ...values };
  const metricAudits = Object.fromEntries(Object.entries(METRIC_AUDITS).map(([key, [id, , good]]) => [
    id, { id, numericValue: all[key], score: all[key] <= good ? 1 : 0.2, displayValue: String(all[key]) },
  ]));
  const url = 'http://localhost:3000/';
  return {
    requestedUrl: url,
    finalDisplayedUrl: url,
    fetchTime: '2026-01-01T00:00:00.000Z',
    lighthouseVersion: '13.0.0',
    configSettings: { formFactor: 'mobile', throttlingMethod: 'devtools' },
    environment: { benchmarkIndex: 3000 },
    runWarnings: [],
    categories: {
      performance: {
        score: 0.5,
        auditRefs: Object.values(METRIC_AUDITS).map(([id, weight]) => ({ id, weight })),
      },
    },
    audits: {
      ...metricAudits,
      'network-requests': { id: 'network-requests', details: { items: requests ?? [request('/', 'Document', 500)] } },
      ...audits,
    },
    ...overrides,
  };
}

export function request(path, resourceType, size, transferSize = size) {
  return { url: `http://localhost:3000${path}`, resourceType, resourceSize: size, transferSize, statusCode: 200 };
}

/** Summarize one run per LCP value, optionally varying everything else. */
export function summaryOf(lcps, options = {}) {
  return summarize(lcps.map((lcp) => makeLhr({ ...options, values: { ...options.values, lcp } })), null).summary;
}
