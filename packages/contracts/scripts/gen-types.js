import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, basename, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile } from 'json-schema-to-typescript';

const here = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(here, '..');
const schemasDir = resolve(pkgRoot, 'schemas/v1');
const outDir = resolve(pkgRoot, 'types/v1');
mkdirSync(outDir, { recursive: true });

const files = readdirSync(schemasDir).filter(f => f.endsWith('.json'));

async function main() {
  for (const file of files) {
    const schemaPath = resolve(schemasDir, file);
    const schema = JSON.parse(readFileSync(schemaPath, 'utf-8'));
    const ts = await compile(schema, schema.title || basename(file, '.json'), { bannerComment: '' });
    const outPath = resolve(outDir, `${basename(file, '.json')}.d.ts`);
    writeFileSync(outPath, ts, 'utf-8');
    console.log(`Generated ${outPath}`);
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
}); 