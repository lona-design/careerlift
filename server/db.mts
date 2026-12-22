import "server-only";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.mts";

const cache = globalThis as typeof globalThis & { careerLiftDb?: PrismaClient };

export function connectionOptions() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("Database configuration missing");
  return { connectionString, connectionTimeoutMillis: 5000, options: "-c timezone=UTC" };
}

export function database() {
  const options = connectionOptions();
  // Hot reload can retain a client generated before the D15 chat models.
  const previous = cache.careerLiftDb;
  if (process.env.NODE_ENV === "development" && previous && !previous.conversation) {
    cache.careerLiftDb = undefined;
    void previous.$disconnect().catch(() => {});
  }
  return cache.careerLiftDb ??= new PrismaClient({
    // This adapter reads and writes timestamps as UTC wall time. Request UTC
    // on our connections so PostgreSQL offsets cannot shift session deadlines.
    adapter: new PrismaPg(options),
  });
}
