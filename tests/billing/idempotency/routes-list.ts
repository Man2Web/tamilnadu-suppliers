// Reads every src/app/api/**/route.ts and lists the ones that change data.
import fs from "node:fs";
import path from "node:path";

const API = path.resolve(__dirname, "../../../src/app/api");

/** Not wrapped on purpose: signing in and out and passwords (each press must run), and the bell's "seen" mark. */
// "company POST" only changes which company this phone or computer shows: a cookie, nothing in the records
export const ALLOWED = ["company POST", "auth/login POST", "auth/logout POST", "auth/change-password POST", "admin/notifications POST", "admin/notifications PATCH", "admin/notifications PUT"];

/** Will be wrapped by whoever is working on that file; passes both ways until then. Empty this list afterwards. */
export const WAITING: string[] = [];

export interface SavingRoute {
  /** "bills/[id]/payments POST" */
  route: string;
  wrapped: boolean;
}

export function savingRoutes(): SavingRoute[] {
  const out: SavingRoute[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (/^route\.(ts|tsx|js)$/.test(e.name)) {
        const source = fs.readFileSync(full, "utf8");
        const name = path.relative(API, dir).split(path.sep).join("/");
        for (const m of ["POST", "PUT", "PATCH", "DELETE"]) {
          const exported = new RegExp(`export\\s+(async\\s+)?(function|const|let|var)\\s+${m}\\b|export\\s*\\{[^}]*\\b${m}\\b[^}]*\\}`).test(source);
          if (!exported) continue;
          const wrapped =
            new RegExp(`export\\s+const\\s+${m}\\s*=\\s*withRequestKey\\(`).test(source) &&
            /import\s*\{[^}]*\bwithRequestKey\b[^}]*\}\s*from\s*"@\/lib\/idempotency\/server"/.test(source);
          out.push({ route: `${name} ${m}`, wrapped });
        }
      }
    }
  };
  walk(API);
  return out.sort((a, b) => a.route.localeCompare(b.route));
}
