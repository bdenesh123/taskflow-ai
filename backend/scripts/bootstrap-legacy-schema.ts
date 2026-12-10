import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { bootstrapLegacySchema } from '../src/database/legacy-bootstrap';

async function main(): Promise<void> {
  let sql: string;
  try {
    sql = await readFile(
      resolve(__dirname, '../database/bootstrap/legacy-schema.sql'),
      'utf8',
    );
  } catch {
    throw new Error('Could not read the legacy bootstrap SQL file.');
  }

  await bootstrapLegacySchema(process.env, sql);
  console.log('Legacy database schema bootstrapped successfully.');
}

void main().catch((error: unknown) => {
  console.error(
    error instanceof Error ? error.message : 'Legacy bootstrap failed.',
  );
  process.exitCode = 1;
});
