import { SourceMap } from 'node:module';

/** Turn a source-map `source` into a path relative to the project root. */
export function cleanSourcePath(source) {
  return source
    .replace(/^turbopack:\/\/\/(?:\[project\]\/)?/, '')
    .replace(/^webpack:\/\/[^/]*\//, '')
    .replace(/^(?:file|https?):\/\/[^/]*\//, '')
    .replace(/[?#].*$/, '')
    .replace(/^…/, '')
    .replace(/^\/+/, '')
    .replace(/^(?:\.{1,2}\/)+/, '');
}

/** npm package a path belongs to, or null for the app's own code. */
export function packageOf(path) {
  const at = path.lastIndexOf('node_modules/');
  if (at === -1) return null;
  const [scope, name] = path.slice(at + 'node_modules/'.length).split('/');
  return scope.startsWith('@') && name ? `${scope}/${name}` : scope;
}

/**
 * Build a resolver from (script url, 0-based line, 0-based column) to an
 * original position. Lines and columns in the result are 1-based.
 *
 * @param {Array<{scriptUrl: string, map?: object}>} sourceMaps Lighthouse's SourceMaps artifact
 */
export function createResolver(sourceMaps) {
  const maps = new Map();
  for (const { scriptUrl, map } of sourceMaps ?? []) {
    if (!map?.mappings && !map?.sections) continue;
    try {
      maps.set(scriptUrl, new SourceMap(map));
    } catch {
      // A malformed map, often a third party's, is the same as having none.
    }
  }
  return (url, line, column) => {
    const entry = maps.get(url)?.findEntry(line, column);
    if (!entry?.originalSource) return null;
    return {
      file: cleanSourcePath(entry.originalSource),
      line: entry.originalLine + 1,
      name: entry.name || null,
    };
  };
}
