import pg from "pg";
import { runMigrations } from "../src/migrate.ts";
import { ADMIN_URL, TEST_DB, TEST_URL } from "./env.ts";

/** Crea una base de test limpia y le aplica las migraciones. */
export default async function setup() {
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${TEST_DB}`);
  await admin.end();
  await runMigrations(TEST_URL);
}
