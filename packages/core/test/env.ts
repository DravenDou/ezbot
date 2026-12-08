export const ADMIN_URL = process.env.TEST_ADMIN_DATABASE_URL ?? "postgres://eveproy:eveproy@localhost:5433/eveproy";
export const TEST_DB = "eveproy_test";
export const TEST_URL = process.env.TEST_DATABASE_URL ?? `postgres://eveproy:eveproy@localhost:5433/${TEST_DB}`;
