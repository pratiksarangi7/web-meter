import Accessibility from 'lighthouse/core/gather/gatherers/accessibility.js';

/** Runs in the page, between loading axe and Lighthouse calling it. */
const KEEP_ALL_ELEMENTS = `{
  const run = window.axe.run;
  window.axe.run = (context, options) => run.call(window.axe, context, { ...options, resultTypes: undefined });
}`;

function findVisibleFrames() {
  return [...document.querySelectorAll('iframe')]
    .filter((frame) => frame.checkVisibility({ visibilityProperty: true }) && frame.clientWidth > 1 && frame.clientHeight > 1)
    .map((frame) => frame.src || '(inline frame)');
}

/**
 * Lighthouse's own axe run, with two gaps filled. Lighthouse tells axe to keep only the first
 * element of each undecided check, which would make the others look fixed after an edit. It also
 * doesn't look inside iframes, and doesn't say so.
 */
export default class AxeGatherer extends Accessibility {
  async getArtifact(context) {
    const { executionContext } = context.driver;
    const evaluate = (fn, options) => executionContext.evaluate(fn, {
      ...options,
      deps: options.deps.flatMap((dep, i) => (i === 0 ? [dep, KEEP_ALL_ELEMENTS] : [dep])),
    });
    const artifact = await super.getArtifact({ ...context, driver: { executionContext: { evaluate } } });
    return { ...artifact, frames: await executionContext.evaluate(findVisibleFrames, { args: [], useIsolation: true }) };
  }
}
