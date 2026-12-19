import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

/** The closest folder at or above `from` that holds a git repository, else `from` itself. */
function projectRoot(from) {
  for (let dir = from; ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, '.git'))) return dir;
    if (dir === path.dirname(dir)) return from;
  }
}

/**
 * Where a project's results live by default. This is outside the project, so its linters and
 * formatters never see them, and the same from any folder inside its repository.
 */
export function defaultResultsDir(cwd, home = homedir()) {
  const root = projectRoot(path.resolve(cwd));
  const id = createHash('sha256').update(root).digest('hex').slice(0, 8);
  return path.join(home, '.web-meter', `${path.basename(root) || 'root'}-${id}`);
}
