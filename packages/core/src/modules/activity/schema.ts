import { bigserial, index, jsonb, pgSchema, text, timestamp } from "drizzle-orm/pg-core";

/** El módulo activity es dueño del schema `activity`: el feed que ve el dashboard. */
export const activitySchema = pgSchema("activity");

export const activityLog = activitySchema.table(
  "activity_log",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    type: text("type").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("activity_log_created_at_idx").on(t.createdAt)],
);
