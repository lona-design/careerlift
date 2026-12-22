import { z } from "zod";

export function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

const email = z.email({ pattern: z.regexes.html5Email }).max(254).refine(address => {
  const [local, domain] = address.split("@");
  return local.length <= 64 && !local.startsWith(".") && !local.endsWith(".") &&
    !local.includes("..") && domain?.includes(".");
});

export const authEmail = z.string().transform(normalizeEmail).pipe(email);
