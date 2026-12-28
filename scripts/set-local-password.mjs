// Set a new sign-in password for the app on THIS computer (never the live app):
//   node scripts/set-local-password.mjs [user name]
// The password is typed here by the person, is not shown, and is stored scrambled, like the app does it.
import fs from "node:fs";
import readline from "node:readline";
import bcrypt from "bcryptjs";
import pg from "pg";

const username = process.argv[2] || "admin";
const line = fs.readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n").find((l) => l.startsWith("DATABASE_URL="));
const url = process.env.LOCAL_DATABASE_URL || (line || "").slice("DATABASE_URL=".length).trim().replace(/^['"]|['"]$/g, "");
if (!url || !["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname)) {
  console.error("Stopped: this only works with the data on this computer.");
  process.exit(1);
}

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: Boolean(process.stdin.isTTY) });
const lines = rl[Symbol.asyncIterator]();
const ask = async (text) => {
  process.stdout.write(text);
  // Nothing of what is typed is shown
  rl._writeToOutput = () => {};
  const { value } = await lines.next();
  process.stdout.write("\n");
  return String(value ?? "").trim();
};

const first = await ask(`New password for "${username}" (at least 6 letters or numbers; nothing shows while you type): `);
const again = await ask("Type it once more: ");
rl.close();
if (first.length < 6) console.log("Not saved: use at least 6 letters or numbers. Run it again.");
else if (first !== again) console.log("Not saved: the two were not the same. Run it again.");
else {
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  const r = await db.query("update users set password_hash = $1, must_change_password = false, updated_at = now() where lower(username) = lower($2)", [await bcrypt.hash(first, 10), username]);
  await db.end();
  console.log(r.rowCount === 1 ? `Saved. Now sign in at http://localhost:3000 with user name "${username}" and this new password.` : `Not saved: there is no user "${username}" here.`);
}
