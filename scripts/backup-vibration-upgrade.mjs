// Prepare a local recovery point only before the standards migration.
// No URL, credential, row data or dump is returned to the CI runner.
import { spawnSync } from "node:child_process";
import { mkdtempSync, renameSync, statSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import pg from "pg";

const url = process.env.DATABASE_URL;
if (!url?.match(/^postgres(ql)?:\/\//)) throw Error("A PostgreSQL URL is required");
const client = new pg.Client({
  connectionString: url, connectionTimeoutMillis: 10000,
  ssl: process.env.PGSSL === "require" ? {rejectUnauthorized: process.env.PGSSL_REJECT_UNAUTHORIZED !== "false"} : undefined,
});
async function needsBackup() {
  await client.connect();
  try {
    const {rows:[state]} = await client.query(
      "SELECT to_regclass('ibex_schema_migrations') AS history, to_regclass('vibration_standard_reviews') AS reviews"
    );
    if (!state.history) return false; // First install, no existing app database.
    const {rowCount} = await client.query(
      "SELECT name FROM ibex_schema_migrations WHERE name = $1", ["0003_vibration_standard_reviews.sql"]
    );
    if (rowCount && !state.reviews) throw Error("Standards migration history does not match the database");
    return !rowCount;
  } finally {
    await client.end();
  }
}

if (await needsBackup()) {
  process.umask(0o077);
  const directory = mkdtempSync(join(homedir(), "ibex-before-vibration-017-"));
  const archive = join(directory, "postgres.dump");
  const partial = archive + ".partial";
  const {host,port,user,database,password,ssl} = client.connectionParameters;
  const env = {PATH: process.env.PATH, HOME: homedir(), PGHOST: host, PGPORT: String(port), PGUSER: user,
    PGDATABASE: database, PGPASSWORD: password || "", PGCONNECT_TIMEOUT: "10",
    PGSSLMODE: ssl ? (ssl.rejectUnauthorized === false ? "require" : "verify-full") : "disable"};
  function check(command, args, capture = false) {
    const task = spawnSync(command, args, {env, encoding:"utf8", timeout:240000, stdio:["ignore",capture?"pipe":"ignore","pipe"]});
    if (task.error || task.status !== 0) {
      const why = task.error?.code || (task.stderr?.includes("version mismatch") ? "version mismatch" : "nonzero exit");
      throw Error(command + " failed (" + why + "), stopping before migration");
    }
    return task.stdout;
  }
  try {
    check("pg_dump", ["-w", "-Fc", "--lock-wait-timeout=15s", "--file", partial]);
    const list = check("pg_restore", ["--list", partial], true);
    if (!list.includes("ibex_schema_migrations") || !list.includes("vibration_iot_packets") || (statSync(partial).mode & 0o077)) {
      throw Error("Pre-upgrade database dump failed validation");
    }
    // Decode the whole archive without executing it against production.
    check("pg_restore", ["--file=/dev/null", partial]);
    renameSync(partial, archive);
    console.log("[deploy] PostgreSQL archive checked before Vibration upgrade:", directory.split("/").pop());
  } catch (error) {
    try { unlinkSync(partial); } catch { /* No partial dump was created. */ }
    throw error;
  }
}
