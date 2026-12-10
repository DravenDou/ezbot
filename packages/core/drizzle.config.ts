import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema.ts",
  out: "./drizzle",
  schemaFilter: ["setup", "inventory", "sales", "finance", "activity", "assistant", "history", "scheduler"],
  dbCredentials: { url: process.env.DATABASE_URL ?? "postgres://eveproy:eveproy@localhost:5433/eveproy" },
});
