import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

const root = dirname(new URL(import.meta.url).pathname);
const schemasDir = resolve(root, '../schemas/v1');
const examplesDir = resolve(root, '../examples/v1');

const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);

function loadSchema(file) {
  const p = resolve(schemasDir, file);
  return JSON.parse(readFileSync(p, 'utf-8'));
}

function loadExample(file) {
  const p = resolve(examplesDir, file);
  return JSON.parse(readFileSync(p, 'utf-8'));
}

const mappings = [
  { schemaFile: 'task.create.json', example: 'task.create.example.json' },
  { schemaFile: 'task.result.json', example: 'task.result.example.json' },
];

let failed = false;

for (const m of mappings) {
  const schema = loadSchema(m.schemaFile);
  const example = loadExample(m.example);
  const validate = ajv.compile(schema);
  const ok = validate(example);
  if (!ok) {
    failed = true;
    console.error(`Validation failed for ${m.example} against ${m.schemaFile}:`);
    console.error(validate.errors);
  } else {
    console.log(`OK: ${m.example} ✓`);
  }
}

if (failed) process.exit(1);
console.log('All examples validated successfully'); 