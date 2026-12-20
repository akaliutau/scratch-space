// Bundle the CLI into one file for npm. Only mcp-remote stays a dependency:
// the CLI starts it as a separate process for the Atlassian sign-in.
import { build } from 'esbuild';
import { chmodSync, copyFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

const path = relative => fileURLToPath(new URL(relative, import.meta.url));
const pkg = JSON.parse(readFileSync(path('package.json'), 'utf8'));
// The published CLI talks to one Forge app. A fork sets its own ID at build time.
const appId = process.env.SCRATCHSPACE_APP_ID ||
  YAML.parse(readFileSync(path('../manifest.yml'), 'utf8')).app.id.split('/').pop();

rmSync(path('dist'), { recursive: true, force: true });
mkdirSync(path('dist'));
await build({
  entryPoints: [path('scratchspace.mjs')],
  outfile: path('dist/scratchspace.mjs'),
  bundle: true, platform: 'node', format: 'esm', target: 'node22', minifySyntax: true, legalComments: 'none',
  define: { __VERSION__: JSON.stringify(pkg.version), __APP_ID__: JSON.stringify(appId) },
  // yaml ships CommonJS for Node. Give its require() calls a real loader.
  banner: { js: "import { createRequire as __cliRequire } from 'node:module'; const require = __cliRequire(import.meta.url);" },
  logLevel: 'warning',
});
chmodSync(path('dist/scratchspace.mjs'), 0o755);
copyFileSync(path('../skills/scratchspace/SKILL.md'), path('dist/SKILL.md'));
copyFileSync(path('../LICENSE'), path('dist/LICENSE'));
console.log('Built ' + pkg.name + ' ' + pkg.version + ' for app ' + appId);
