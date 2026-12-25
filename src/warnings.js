/** Requests that only a dev server makes. */
export const DEV_URL = /\/@vite\/client|\/@react-refresh|\/_next\/static\/development\/|hmr-client|webpack-dev-server|react-refresh/;

export const isLocal = (url) => /^(localhost|127\.0\.0\.1|\[::1\])$/.test(new URL(url).hostname);

/** The page a URL names, including hash routes such as #/login but not anchors such as #top. */
function pathOf(url) {
  const { pathname, hash } = new URL(url);
  return pathname.replace(/\/$/, '') + (hash.startsWith('#/') ? hash.replace(/\/$/, '') : '');
}

export function redirectWarning(lhr) {
  if (pathOf(lhr.requestedUrl) === pathOf(lhr.finalDisplayedUrl)) return null;
  return `The page redirected to ${lhr.finalDisplayedUrl}, so that is what was measured (a login page, perhaps?).`;
}

/** Dev servers add their own elements to the page, which can fail checks the app has nothing to do with. */
export function devToolsWarning(elements) {
  const count = elements.filter(({ path }) => /VITE-ERROR-OVERLAY|NEXTJS-PORTAL/.test(path ?? '')).length;
  if (!count) return null;
  return `${count} failing element(s) belong to the dev server's own overlay, not the app. If it shows a build error, fix that and measure again. Otherwise measure a production build.`;
}
