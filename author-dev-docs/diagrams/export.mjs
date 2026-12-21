// Exports the architecture diagram (design §11.1) to PNG and PDF.
// Usage: node author-dev-docs/diagrams/export.mjs
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const design = readFileSync(join(here, '..', 'system-design-final-draft.md'), 'utf8');

// The first mermaid block after the "### 11.1" heading.
const section = design.slice(design.indexOf('### 11.1'));
const match = /```mermaid\r?\n([\s\S]*?)```/.exec(section);
if (!match) throw new Error('No mermaid block found under "### 11.1" in the design document.');

const tmp = join(here, 'architecture.tmp.mmd');
writeFileSync(tmp, match[1]);
try {
  for (const ext of ['png', 'pdf']) {
    const out = join(here, `architecture.${ext}`);
    // This mermaid-cli version sizes the PNG with --size (older ones used -w).
    // shell: true lets Windows resolve npx.cmd; the paths contain no shell metacharacters.
    execFileSync('npx', ['-y', '@mermaid-js/mermaid-cli', '-i', `"${tmp}"`, '-o', `"${out}"`, '--size', '2000'], { stdio: 'inherit', shell: true });
    console.log(`wrote ${out}`);
  }
} finally {
  rmSync(tmp, { force: true });
}
