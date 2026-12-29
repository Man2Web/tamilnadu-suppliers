import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

// A throwaway copy of the local database, three throwaway sign-ins and the built app on port 3410.
// Never the live server, never the real database.
export const ROOT = path.resolve(__dirname, "../..");
export const CACHE = path.join(ROOT, "node_modules/.cache/e2e");
export const PORT = 3410;

export default async function globalSetup() {
  if (process.env.E2E_KEEP && (await up())) return; // server left running from the last run
  fs.mkdirSync(CACHE, { recursive: true });
  // The app's own local settings; the database name and the session secret are replaced below
  const local: Record<string, string> = {};
  for (const l of fs.readFileSync(path.join(ROOT, ".env.local"), "utf8").split("\n")) {
    const m = /^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(l);
    if (m) local[m[1]] = m[2].replace(/^(["'])(.*)\1$/, "$2");
  }
  const env = { ...process.env, ...local, LC_ALL: "en_US.UTF-8" } as NodeJS.ProcessEnv;
  const url = local.DATABASE_URL;
  if (!url || !/@(localhost|127\.0\.0\.1)[:/]|host=\/tmp/.test(url)) throw new Error("DATABASE_URL in .env.local is not this computer's database.");
  const db = "tns_e2e_web";
  const sh = (cmd: string) => execFileSync("/bin/zsh", ["-c", cmd], { env, stdio: "pipe" }).toString();
  sh(`psql -h /tmp -d postgres -qAtc "select pg_terminate_backend(pid) from pg_stat_activity where datname='${db}'"; dropdb -h /tmp --if-exists ${db}; createdb -h /tmp ${db} && pg_dump -h /tmp tamilnadu_suppliers | psql -h /tmp -q -d ${db} >/dev/null 2>&1`);
  for (const f of fs.readdirSync(path.join(ROOT, "supabase/migrations"))) if (/request_keys|companies_apart|foot_notes/.test(f)) sh(`psql -h /tmp -q -d ${db} -f '${path.join(ROOT, "supabase/migrations", f)}'`);
  const password = randomBytes(12).toString("base64url");
  const appEnv = { ...env, DATABASE_URL: url.replace(/\/[^/]*$/, `/${db}`), SESSION_SECRET: randomBytes(48).toString("base64url"), JITI_JSX: "1", JITI_ALIAS: JSON.stringify({ "@": path.join(ROOT, "src") }), E2E_PASSWORD: password, E2E_IDS: path.join(CACHE, "ids.json") };
  const seeded = execFileSync(path.join(ROOT, "node_modules/.bin/jiti"), [path.join(ROOT, "tests/e2e/seed.ts")], { env: appEnv, cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] }).toString();
  if (!/SEEDED/.test(seeded)) throw new Error("Sample data was not made: " + seeded.slice(-400));

  const log = fs.openSync(path.join(CACHE, "server.log"), "w");
  const appDir = process.env.E2E_APP_DIR || ROOT;
  const server = spawn(process.execPath, [path.join(ROOT, "node_modules/next/dist/bin/next"), "start", "-p", String(PORT), "--keepAliveTimeout", "70000"], { cwd: appDir, env: appEnv, stdio: ["ignore", log, log], detached: Boolean(process.env.E2E_KEEP) });
  fs.writeFileSync(path.join(CACHE, "server.pid"), String(server.pid));
  if (process.env.E2E_KEEP) server.unref();
  for (let i = 0; i < 120 && !(await up()); i++) await new Promise((r) => setTimeout(r, 250));
  if (!(await up())) throw new Error("The app did not start: " + fs.readFileSync(path.join(CACHE, "server.log"), "utf8").slice(-600));

  // Sign in once through the real sign-in page address and keep the cookies for the tests
  for (const who of ["owner", "staff", "accounts"]) {
    const res = await fetch(`http://localhost:${PORT}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: `e2e_${who}`, password }) });
    if (!res.ok) throw new Error(`Sign-in failed for the test ${who}: ${res.status} ${(await res.text()).slice(0, 200)}`);
    const cookies = res.headers.getSetCookie().map((c) => { const [nv] = c.split(";"); const i = nv.indexOf("="); return { name: nv.slice(0, i), value: nv.slice(i + 1), domain: "localhost", path: "/", expires: -1, httpOnly: true, secure: false, sameSite: "Lax" as const }; });
    fs.writeFileSync(path.join(CACHE, `${who}.json`), JSON.stringify({ cookies, origins: [] }), { mode: 0o600 });
  }
  fs.writeFileSync(path.join(CACHE, "login.json"), JSON.stringify({ username: "e2e_owner", password }), { mode: 0o600 });
  if (!process.env.E2E_KEEP) return async () => { server.kill(); await new Promise((r) => setTimeout(r, 500)); sh(`dropdb -h /tmp --if-exists --force ${db}`); };
}

async function up() {
  return fetch(`http://localhost:${PORT}/login`).then((r) => r.ok).catch(() => false);
}
