/**
 * Test helpers: a freshly migrated scratch database (<db>_<suffix>), so tests never touch the
 * development database.
 */
import postgres from "postgres";
import { runMigrations } from "./migrate.ts";

/** Creates and migrates the scratch database. Call `drop()` when the suite is done. */
export async function openScratchDatabase(
  baseUrl: string,
  suffix: string,
): Promise<{ url: string; drop: () => Promise<void> }> {
  const url = new URL(baseUrl);
  const name = `${url.pathname.slice(1)}_${suffix}`;
  if (!/^[a-z0-9_]+$/.test(name)) throw new Error(`Unsafe scratch database name: ${name}`);
  url.pathname = `/${name}`;

  const admin = postgres(baseUrl, { max: 1, onnotice: () => {} });
  const drop = async () => {
    await admin.unsafe(`drop database if exists "${name}" with (force)`);
  };
  try {
    await drop();
    await admin.unsafe(`create database "${name}"`);
    await runMigrations(url.toString());
  } catch (error) {
    await drop().finally(() => admin.end());
    throw error;
  }
  return {
    url: url.toString(),
    drop: () => drop().finally(() => admin.end()),
  };
}

/** Runs `fn` against a scratch database and drops it afterwards. */
export async function withScratchDatabase<T>(
  baseUrl: string,
  suffix: string,
  fn: (url: string) => Promise<T>,
): Promise<T> {
  const scratch = await openScratchDatabase(baseUrl, suffix);
  try {
    return await fn(scratch.url);
  } finally {
    await scratch.drop();
  }
}
