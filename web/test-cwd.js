// Vendored agent-run tests read paths relative to the web directory, while
// npm test starts from the repository root. Forked Vitest workers permit chdir.
import { join } from 'node:path';
if (!process.cwd().endsWith('/web')) process.chdir(join(process.cwd(), 'web'));
