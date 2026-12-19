import * as chromeLauncher from 'chrome-launcher';
import lighthouse, { desktopConfig } from 'lighthouse';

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

async function runOnce(url, { formFactor, throttling, profile }) {
  // A new browser each time, so no run inherits another's cache or JIT state.
  const chrome = await chromeLauncher.launch({ chromeFlags: ['--headless=new'] });
  try {
    const result = await lighthouse(url, {
      port: chrome.port,
      output: 'json',
      logLevel: 'error',
      onlyCategories: ['performance'],
      disableFullPageScreenshot: true,
      ...(formFactor === 'desktop' ? DESKTOP : {}),
      throttlingMethod: throttling,
      ...(profile ? { additionalTraceCategories: PROFILER_CATEGORY } : {}),
    });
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
