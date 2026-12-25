import * as chromeLauncher from 'chrome-launcher';
import lighthouse, { defaultConfig, desktopConfig } from 'lighthouse';
import AxeGatherer from './axe-gatherer.js';

const A11Y_CONFIG = {
  ...defaultConfig,
  artifacts: defaultConfig.artifacts.map((artifact) => (
    artifact.id === 'Accessibility' ? { ...artifact, gatherer: { implementation: AxeGatherer } } : artifact
  )),
};
const PROFILER_CATEGORY = 'disabled-by-default-v8.cpu_profiler';

// Lighthouse's desktop preset leaves the network unthrottled outside simulate
// mode. Fill in the gaps with the factors it uses for its mobile preset.
const desktop = desktopConfig.settings;
const DESKTOP = {
  ...desktop,
  throttling: {
    ...desktop.throttling,
    requestLatencyMs: desktop.throttling.rttMs * 3.75,
    downloadThroughputKbps: desktop.throttling.throughputKbps * 0.9,
    uploadThroughputKbps: desktop.throttling.throughputKbps * 0.9,
  },
};

async function runOnce(url, { category = 'performance', formFactor, throttling, profile }) {
  // A new browser each time, so no run inherits another's cache or JIT state.
  const chrome = await chromeLauncher.launch({ chromeFlags: ['--headless=new'] });
  try {
    const result = await lighthouse(url, {
      port: chrome.port,
      output: 'json',
      logLevel: 'error',
      onlyCategories: [category],
      disableFullPageScreenshot: true,
      ...(formFactor === 'desktop' ? DESKTOP : {}),
      throttlingMethod: throttling,
      ...(profile ? { additionalTraceCategories: PROFILER_CATEGORY } : {}),
    }, category === 'accessibility' ? A11Y_CONFIG : undefined);
    const { runtimeError } = result.lhr;
    if (runtimeError) throw new Error(`${runtimeError.code}: ${runtimeError.message}`);
    return result;
  } finally {
    await chrome.kill();
  }
}

async function withRetry(fn, onRetry) {
  try {
    return await fn();
  } catch (error) {
    onRetry(error);
    return fn();
  }
}

/** Fail fast on a dead server, and let it do any first-request work off the clock. */
async function checkReachable(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    await response.arrayBuffer();
  } catch (error) {
    const reason = error.cause?.code ?? error.message;
    throw new Error(`Cannot reach ${url} (${reason}). Is the server running?`);
  }
}

/**
 * Run Lighthouse `runs` times, then once more with the CPU profiler on.
 * The profiled run slows the page down, so it never contributes to the metrics.
 */
export async function measure(url, { runs, formFactor, throttling, profile, log }) {
  await checkReachable(url);
  const lhrs = [];
  for (let i = 1; i <= runs; i++) {
    const { lhr } = await withRetry(
      () => runOnce(url, { formFactor, throttling }),
      (error) => log(`run ${i} failed (${error.message}), retrying once`),
    );
    lhrs.push(lhr);
    log(`run ${i}/${runs}: score ${Math.round((lhr.categories.performance.score ?? 0) * 100)}, LCP ${lhr.audits['largest-contentful-paint'].displayValue}`);
  }

  if (!profile) return { lhrs, profiled: null };
  log('profiling run (not counted in the metrics)');
  try {
    const { artifacts } = await runOnce(url, { formFactor, throttling, profile: true });
    return {
      lhrs,
      profiled: { traceEvents: artifacts.Trace.traceEvents, sourceMaps: artifacts.SourceMaps },
    };
  } catch (error) {
    log(`profiling run failed (${error.message}); continuing without CPU hotspots`);
    return { lhrs, profiled: null };
  }
}

const runCategoryOnce = (url, category, device) => runOnce(url, { category, formFactor: device, throttling: 'provided' });

async function runA11yOnce(url, device) {
  const { lhr, artifacts } = await runCategoryOnce(url, 'accessibility', device);
  const axe = artifacts.Accessibility;
  // Lighthouse reports a crash here as dozens of separate failed audits.
  if (!axe?.violations) throw new Error(`The accessibility checks could not run: ${axe?.message ?? 'no result'}`);
  return { lhr, axe };
}

async function runBestPracticesOnce(url, device) {
  const { lhr, artifacts } = await runCategoryOnce(url, 'best-practices', device);
  return { lhr, sourceMaps: artifacts.SourceMaps, scripts: artifacts.Scripts };
}

async function runSeoOnce(url, device) {
  const { lhr, artifacts } = await runCategoryOnce(url, 'seo', device);
  return { lhr, robotsTxt: artifacts.RobotsTxt, anchors: artifacts.AnchorElements, links: artifacts.LinkElements, metas: artifacts.MetaElements };
}

/**
 * Run a category's checks once per device. They look at the finished page rather than at
 * timings, so there is nothing to average and no reason to slow the page down.
 */
async function measureDevices(url, category, runDevice, { devices, log }) {
  await checkReachable(url);
  const results = [];
  for (const device of devices) {
    const result = await withRetry(
      () => runDevice(url, device),
      (error) => log(`${device} run failed (${error.message}), retrying once`),
    );
    results.push({ device, ...result });
    const { score } = result.lhr.categories[category];
    log(`${device}: score ${score === null ? 'unknown' : Math.round(score * 100)}`);
  }
  return results;
}

export const measureA11y = (url, options) => measureDevices(url, 'accessibility', runA11yOnce, options);
export const measureBestPractices = (url, options) => measureDevices(url, 'best-practices', runBestPracticesOnce, options);
export const measureSeo = (url, options) => measureDevices(url, 'seo', runSeoOnce, options);
