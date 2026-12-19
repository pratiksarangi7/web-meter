import { packageOf } from './sources.js';

const IDLE = new Set(['(root)', '(program)', '(idle)', '(garbage collector)']);

/** Rebuild sampling profiles from a trace's ProfileChunk events, one per thread. */
function readProfiles(traceEvents) {
  const profiles = new Map();
  for (const event of traceEvents) {
    if (event.name !== 'ProfileChunk') continue;
    const key = `${event.pid}:${event.id}`;
    if (!profiles.has(key)) profiles.set(key, { nodes: new Map(), selfUs: new Map() });
    const { nodes, selfUs } = profiles.get(key);
    const data = event.args?.data ?? {};
    for (const node of data.cpuProfile?.nodes ?? []) nodes.set(node.id, node);
    const samples = data.cpuProfile?.samples ?? [];
    const deltas = data.timeDeltas ?? [];
    samples.forEach((id, i) => {
      selfUs.set(id, (selfUs.get(id) ?? 0) + Math.max(0, deltas[i] ?? 0));
    });
  }
  return [...profiles.values()];
}

/**
 * Attribute sampled CPU time to source functions.
 *
 * `selfMs` is time in the function's own body; `totalMs` includes everything it
 * called, counted once per stack so recursion doesn't inflate it.
 *
 * @param {object[]} traceEvents
 * @param {(url: string, line: number, column: number) => ({file: string, line: number, name: string | null} | null)} resolve
 * @param {{limit?: number, minMs?: number}} [options]
 */
export function findHotspots(traceEvents, resolve, { limit = 8, minMs = 20 } = {}) {
  const functions = new Map();
  const packages = new Map();
  let scriptUs = 0;
  let mappedUs = 0;

  for (const { nodes, selfUs } of readProfiles(traceEvents)) {
    const frames = new Map();
    const frameOf = (node) => {
      if (frames.has(node.id)) return frames.get(node.id);
      const { functionName, url, lineNumber = 0, columnNumber = 0 } = node.callFrame;
      let frame = null;
      if (url && /^https?:/.test(url) && !IDLE.has(functionName)) {
        const source = resolve(url, lineNumber, columnNumber);
        const file = source?.file ?? url;
        const line = source?.line ?? lineNumber + 1;
        frame = {
          key: `${file}:${line}:${source ? '' : columnNumber}`,
          name: source?.name || functionName || '(anonymous)',
          file,
          line,
          column: source ? undefined : columnNumber + 1,
          mapped: Boolean(source),
          package: source ? packageOf(source.file) : null,
        };
      }
      frames.set(node.id, frame);
      return frame;
    };

    for (const [id, us] of selfUs) {
      const seen = new Set();
      let owner = null;
      for (let node = nodes.get(id); node; node = nodes.get(node.parent)) {
        const frame = frameOf(node);
        if (!frame) continue;
        if (!functions.has(frame.key)) functions.set(frame.key, { ...frame, selfUs: 0, totalUs: 0 });
        const fn = functions.get(frame.key);
        // Native calls (Array.sort, JSON.parse) have no URL; charge their caller.
        if (!owner) {
          owner = frame;
          fn.selfUs += us;
        }
        if (!seen.has(frame.key)) {
          seen.add(frame.key);
          fn.totalUs += us;
        }
      }
      if (!owner) continue;
      scriptUs += us;
      if (owner.mapped) mappedUs += us;
      if (owner.package) packages.set(owner.package, (packages.get(owner.package) ?? 0) + us);
    }
  }

  const ms = (us) => Math.round(us / 1000);
  // Once most time is mapped, the unmapped leftovers are bundler wrappers, not leads.
  const mostlyMapped = mappedUs > scriptUs / 2;
  const own = [...functions.values()].filter(
    (f) => !f.package && ms(f.totalUs) >= minMs && (f.mapped || !mostlyMapped),
  );
  return {
    scriptMs: ms(scriptUs),
    mappedShare: scriptUs ? Number((mappedUs / scriptUs).toFixed(2)) : null,
    functions: own
      .sort((a, b) => b.selfUs - a.selfUs || b.totalUs - a.totalUs)
      .slice(0, limit)
      .map(({ name, file, line, column, mapped, selfUs, totalUs }) => ({
        name, file, line, column, mapped, selfMs: ms(selfUs), totalMs: ms(totalUs),
      })),
    packages: [...packages]
      .map(([name, us]) => ({ name, selfMs: ms(us) }))
      .filter((p) => p.selfMs >= minMs)
      .sort((a, b) => b.selfMs - a.selfMs)
      .slice(0, limit),
  };
}
