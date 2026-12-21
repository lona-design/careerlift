import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.mts";

async function checkDatabase() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString || !URL.canParse(connectionString)) {
    throw new Error("Invalid configuration");
  }
  const url = new URL(connectionString);
  if (!["postgresql:", "postgres:"].includes(url.protocol) ||
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || url.search) {
    console.error("This check requires a local PostgreSQL URL without query parameters.");
    process.exitCode = 1;
    return;
  }

  const adapter = new PrismaPg({ connectionString, connectionTimeoutMillis: 5000 });
  const prisma = new PrismaClient({ adapter });
  try {
    const rows = await prisma.$queryRaw`SELECT 1 AS result`;
    if (rows.length !== 1 || rows[0].result !== 1) throw new Error("Unexpected result");
    console.log("Prisma SELECT 1 returned 1.");
  } finally {
    await prisma.$disconnect();
  }
}

checkDatabase().catch(error => {
  // Never log driver messages, connection details or environment values.
  const code = error?.code;
  const reason = ["P1000", "P1001", "P1010", "EPERM", "ECONNREFUSED"].includes(code) ? code : "check local settings";
  console.error("Prisma connectivity check failed:", reason);
  process.exitCode = 1;
});
