import "server-only";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.mts";

const cache = globalThis as typeof globalThis & { careerLiftDb?: PrismaClient };

export function database() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("Database configuration missing");
  return cache.careerLiftDb ??= new PrismaClient({
    // This adapter reads and writes timestamps as UTC wall time. Request UTC
    // on our connections so PostgreSQL offsets cannot shift session deadlines.
    adapter: new PrismaPg({ connectionString, connectionTimeoutMillis: 5000, options: "-c timezone=UTC" }),
  });
}
