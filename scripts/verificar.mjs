#!/usr/bin/env node
/**
 * pnpm verificar — la red de seguridad contra regresiones.
 *
 * Corre TODO lo que puede romperse con un cambio, en el mismo orden que CI, y
 * termina con un resumen (y verificacion-resultado.md) que se pega en el PR:
 *
 *   1. dominio        @nv/domain compila (contratos que usan api y web)
 *   2. prisma         cliente de Prisma generado
 *   3. migraciones    schema.prisma == migraciones (si alguien cambia el modelo
 *                     sin migración, producción se rompe: aquí falla antes)
 *   4. tipos          typecheck de todo el monorepo
 *   5. lint           eslint de todo el monorepo
 *   6. build          build de api + web
 *   7. unit-api       pruebas unitarias de la API + umbral de cobertura
 *   8. unit-web       pruebas unitarias de la web + umbral de cobertura
 *   9. integracion    pruebas *.it.spec.ts de la API contra PostgreSQL REAL
 *                     (reinicios de campañas, candados, horarios, Tienda…)
 *  10. e2e            TODA la suite Playwright contra api + web reales
 *  11. paquete        arma el paquete de cPanel, lo ARRANCA como lo hace
 *                     Passenger (aplica las migraciones él mismo) y corre las
 *                     pruebas de humo de los flujos clave contra ese paquete
 *
 * Base de datos: si VERIFICAR_DATABASE_URL apunta a un PostgreSQL (con permiso
 * para crear bases), se usa ese servidor; si no, se levanta uno temporal con
 * embedded-postgres. Cada paso usa su propia base, recién creada.
 *
 * Opciones:
 *   --rapido            solo 1–8 (sin base de datos ni navegador)
 *   --solo=a,b          solo esos pasos (más los previos que necesiten:
 *                       dominio y prisma siempre; build antes de e2e)
 *   --sin=a,b           salta esos pasos (queda escrito en el resumen)
 *
 * Sale con código 1 si algo falla. Nunca toca producción ni servicios externos.
 */
import { spawn, execSync } from "node:child_process";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const apiDir = join(root, "apps", "api");
const webDir = join(root, "apps", "web");
// «pg» llega como dependencia de embedded-postgres (devDependency de la raíz).
const requireRoot = createRequire(join(root, "package.json"));
const requirePg = () => createRequire(requireRoot.resolve("embedded-postgres"))("pg");

// ── opciones ──────────────────────────────────────────────────────────────
const args = process.argv.slice(2);
const listArg = (name) =>
  (args.find((a) => a.startsWith(`--${name}=`)) ?? "").split("=")[1]?.split(",").filter(Boolean) ?? [];
const rapido = args.includes("--rapido");
const solo = listArg("solo");
const sin = listArg("sin");

const ALL = [
  "dominio",
  "prisma",
  "migraciones",
  "tipos",
  "lint",
  "build",
  "unit-api",
  "unit-web",
  "integracion",
  "e2e",
  "paquete",
];
const NEEDS_DB = new Set(["migraciones", "integracion", "e2e", "paquete"]);
const RAPIDO = ["dominio", "prisma", "tipos", "lint", "build", "unit-api", "unit-web"];
// Requisitos que siempre deben correr antes (si se pidió un paso suelto).
const PREREQ = ["dominio", "prisma"];

// Pasos que necesitan otro antes (e2e arranca apps/api/dist).
const DEPS = { e2e: ["build"] };
let wanted = rapido
  ? RAPIDO
  : solo.length
    ? [...new Set([...PREREQ, ...solo.flatMap((s) => [...(DEPS[s] ?? []), s])])]
    : ALL;
for (const s of [...solo, ...sin]) {
  if (!ALL.includes(s)) {
    console.error(`Paso desconocido: «${s}». Pasos: ${ALL.join(", ")}`);
    process.exit(2);
  }
}
const skipped = ALL.filter((s) => !wanted.includes(s) || sin.includes(s));
wanted = ALL.filter((s) => wanted.includes(s) && !sin.includes(s));

// ── utilidades ────────────────────────────────────────────────────────────
const results = [];
const children = new Set();

function sh(cmd, { cwd = root, env = {}, quiet = false } = {}) {
  return new Promise((resolve, reject) => {
    if (!quiet) console.log(`\n  $ ${cmd}`);
    const child = spawn(cmd, {
      cwd,
      shell: true,
      stdio: quiet ? "ignore" : "inherit",
      env: { ...process.env, FORCE_COLOR: "1", ...env },
    });
    children.add(child);
    child.on("exit", (code) => {
      children.delete(child);
      code === 0 ? resolve() : reject(new Error(`«${cmd}» terminó con código ${code}`));
    });
    child.on("error", reject);
  });
}

/** Lanza un proceso de fondo (servidor). Devuelve una función para pararlo. */
function background(cmd, { cwd = root, env = {}, label, logName }) {
  // El registro completo queda en scratch/verificar/<logName>.log para revisarlo.
  const logDir = join(root, "scratch", "verificar");
  mkdirSync(logDir, { recursive: true });
  const logFile = join(logDir, `${logName}.log`);
  writeFileSync(logFile, "");
  const child = spawn(cmd, {
    cwd,
    shell: true,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, ...env },
  });
  children.add(child);
  const tail = [];
  const keep = (buf) => {
    appendFileSync(logFile, buf);
    for (const line of buf.toString().split("\n")) {
      if (!line.trim()) continue;
      tail.push(line);
      if (tail.length > 60) tail.shift();
    }
  };
  child.stdout.on("data", keep);
  child.stderr.on("data", keep);
  return {
    exited: () => child.exitCode !== null || child.signalCode !== null,
    tail: () => `${tail.join("\n")}\n(registro completo: ${logFile})`,
    label,
    stop: () =>
      new Promise((resolve) => {
        if (child.exitCode !== null) return resolve();
        child.once("exit", () => resolve());
        try {
          process.kill(-child.pid, "SIGTERM");
        } catch {
          /* ya terminó */
        }
        setTimeout(() => {
          try {
            process.kill(-child.pid, "SIGKILL");
          } catch {
            /* ya terminó */
          }
          resolve();
        }, 8000);
      }).finally(() => children.delete(child)),
  };
}

async function waitFor(url, { timeoutMs = 120_000, proc, check } = {}) {
  const until = Date.now() + timeoutMs;
  let last = "";
  while (Date.now() < until) {
    if (proc?.exited()) {
      throw new Error(`${proc.label} se cerró al arrancar.\n── últimas líneas ──\n${proc.tail()}`);
    }
    try {
      const res = await fetch(url);
      const body = await res.text();
      if (res.ok && (!check || check(body))) return body;
      last = `HTTP ${res.status}: ${body.slice(0, 200)}`;
    } catch (e) {
      last = e.message;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(
    `No respondió ${url} en ${timeoutMs / 1000} s (${last}).` +
      (proc ? `\n── últimas líneas de ${proc.label} ──\n${proc.tail()}` : ""),
  );
}

function portFree(port) {
  return new Promise((resolve) => {
    const srv = createServer()
      .once("error", () => resolve(false))
      .once("listening", () => srv.close(() => resolve(true)))
      .listen(port, "0.0.0.0");
  });
}

async function needPorts(...ports) {
  for (const p of ports) {
    if (!(await portFree(p))) {
      throw new Error(`El puerto ${p} está ocupado. Cierra lo que lo usa (¿pnpm dev?) y repite.`);
    }
  }
}

// ── PostgreSQL ────────────────────────────────────────────────────────────
let pgServer = null; // { adminUrl, stop }

async function startPostgres() {
  if (pgServer) return pgServer;
  const given = process.env.VERIFICAR_DATABASE_URL;
  if (given) {
    pgServer = { adminUrl: given, stop: async () => {} };
    return pgServer;
  }
  const EmbeddedPostgres = (await import("embedded-postgres")).default;
  // Como root, embedded-postgres corre initdb como «postgres»: la carpeta debe
  // ser accesible para ese usuario.
  const base = mkdtempSync(join(process.platform === "win32" ? tmpdir() : "/var/tmp", "nv-verificar-"));
  if (process.platform !== "win32") chmodSync(base, 0o777);
  const port = Number(process.env.VERIFICAR_PG_PORT ?? 55432);
  if (!(await portFree(port))) throw new Error(`El puerto ${port} (PostgreSQL temporal) está ocupado.`);
  const pg = new EmbeddedPostgres({
    databaseDir: join(base, "data"),
    user: "nvcore",
    password: "nvcore",
    port,
    persistent: false,
    onLog: () => {},
  });
  console.log(`\n  PostgreSQL temporal en el puerto ${port} (${base})`);
  await pg.initialise();
  await pg.start();
  pgServer = {
    adminUrl: `postgresql://nvcore:nvcore@localhost:${port}/postgres`,
    stop: async () => {
      await pg.stop().catch(() => {});
      rmSync(base, { recursive: true, force: true });
    },
  };
  return pgServer;
}

/** Crea (o recrea vacía) una base y devuelve su URL. */
async function freshDb(name) {
  const { adminUrl } = await startPostgres();
  const { Client } = requirePg();
  const client = new Client({ connectionString: adminUrl });
  await client.connect();
  try {
    await client.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await client.query(`CREATE DATABASE "${name}"`);
  } finally {
    await client.end();
  }
  const u = new URL(adminUrl);
  u.pathname = `/${name}`;
  u.searchParams.set("schema", "public");
  return u.toString();
}

// Variables con las que corre la suite E2E (las mismas que CI).
const E2E_ENV = {
  JWT_SECRET: "verificar-secret-at-least-16-characters",
  ALLOW_OPEN_WORKSPACE_CLAIM: "true",
  NV_BILLING_WORKSPACE: "nv-cobros",
  NV_SUPER_ADMINS: "e2e_superadmin@nv.tv",
  TRIAL_FINGERPRINT_CHECK: "false",
};
// Sin Redis, como en cPanel (colas en memoria). Un REDIS_URL heredado del
// entorno de quien corre la verificación no debe colarse.
delete process.env.REDIS_URL;

// Navegador para Playwright: si PW_CHROMIUM_PATH ya viene, se respeta; en la
// sandbox de Claude hay uno preinstalado en /opt/pw-browsers; en CI se usa el
// que instala «playwright install».
const pwEnv = process.env.PW_CHROMIUM_PATH ? {} : sandboxChromium();
function sandboxChromium() {
  if (!existsSync("/opt/pw-browsers")) return {};
  try {
    const bin = execSync("find -L /opt/pw-browsers -maxdepth 4 -type f -name chrome | head -1").toString().trim();
    return bin ? { PW_CHROMIUM_PATH: bin } : {};
  } catch {
    return {};
  }
}

// Pruebas de humo de los flujos clave: se corren también contra el paquete.
const HUMO = ["e2e/flujos-clave.spec.ts", "e2e/smoke.spec.ts"];

// ── pasos ─────────────────────────────────────────────────────────────────
const STEPS = {
  dominio: {
    nombre: "Contratos @nv/domain compilan",
    run: () => sh("pnpm --filter @nv/domain build"),
  },
  prisma: {
    nombre: "Cliente de Prisma generado",
    run: () => sh("pnpm --filter @nv/api prisma:generate"),
  },
  migraciones: {
    nombre: "schema.prisma coincide con las migraciones",
    run: async () => {
      const shadow = await freshDb("nv_verif_shadow");
      try {
        await sh(
          "pnpm exec prisma migrate diff --from-migrations prisma/migrations --to-schema-datamodel prisma/schema.prisma " +
            `--shadow-database-url "${shadow}" --exit-code`,
          { cwd: apiDir },
        );
      } catch {
        throw new Error(
          "schema.prisma tiene cambios SIN migración (o una migración no coincide). " +
            "Crea la migración que falta en apps/api/prisma/migrations antes de entregar.",
        );
      }
    },
  },
  tipos: { nombre: "Typecheck (TypeScript)", run: () => sh("pnpm typecheck") },
  lint: { nombre: "Lint (ESLint)", run: () => sh("pnpm lint") },
  build: { nombre: "Build api + web", run: () => sh("pnpm build") },
  "unit-api": {
    nombre: "Pruebas unitarias API + cobertura",
    run: () => sh("pnpm --filter @nv/api test:coverage", { env: { IT_DATABASE_URL: "" } }),
  },
  "unit-web": {
    nombre: "Pruebas unitarias web + cobertura",
    run: () => sh("pnpm --filter @nv/web test:coverage"),
  },
  integracion: {
    nombre: "Pruebas de integración API con PostgreSQL real",
    run: async () => {
      const url = await freshDb("nv_verif_it");
      await sh("pnpm exec prisma migrate deploy", { cwd: apiDir, env: { DATABASE_URL: url } });
      // Un archivo a la vez: comparten la base y algunos barren tablas enteras.
      await sh("pnpm exec vitest run --no-file-parallelism .it.spec", {
        cwd: apiDir,
        env: { IT_DATABASE_URL: url, DATABASE_URL: url },
      });
    },
  },
  e2e: {
    nombre: "E2E completo (Playwright, todas las pruebas)",
    run: async () => {
      await needPorts(3000, 4000);
      const url = await freshDb("nv_verif_e2e");
      // Carpeta de archivos propia (la prueba de fotos/audios del Inbox la usa).
      const mediaDir = join(root, "scratch", "verificar", "media");
      rmSync(mediaDir, { recursive: true, force: true });
      mkdirSync(mediaDir, { recursive: true });
      const env = {
        MEDIA_DIR: mediaDir,
        ...E2E_ENV,
        DATABASE_URL: url,
        PORT: "4000",
        CORS_ORIGINS: "http://localhost:3000",
        VITE_API_URL: "http://localhost:4000",
      };
      await sh("pnpm exec prisma migrate deploy", { cwd: apiDir, env });
      // La web se compila apuntando a la API local (el build normal no lleva URL).
      await sh("pnpm --filter @nv/web build", { env });
      const api = background("node dist/main.js", { cwd: apiDir, env, label: "la API", logName: "api" });
      const web = background("pnpm exec vite preview --port 3000 --strictPort --host", {
        cwd: webDir,
        env,
        label: "la web",
        logName: "web",
      });
      try {
        await waitFor("http://localhost:4000/api/health/ready", { proc: api });
        await waitFor("http://localhost:3000/login", { proc: web });
        await sh("pnpm exec playwright test", { cwd: webDir, env: { ...env, ...pwEnv } });
      } finally {
        await api.stop();
        await web.stop();
      }
    },
  },
  paquete: {
    nombre: "Paquete cPanel arranca y pasa el humo",
    run: async () => {
      const port = 4100;
      await needPorts(port);
      await sh("node scripts/empaquetar-cpanel.mjs");
      // Lo mismo que el botón «Run NPM Install» de cPanel (el zip ya quedó
      // hecho; esto solo instala dentro de la carpeta para poder arrancarla).
      await sh("npm install --omit=dev --no-audit --no-fund", { cwd: join(root, "deploy-cpanel") });
      const url = await freshDb("nv_verif_paquete");
      // Igual que Passenger: un solo proceso Node, base vacía; passenger-start
      // aplica las migraciones y sirve api + web en la misma URL.
      const env = {
        ...E2E_ENV,
        DATABASE_URL: url,
        PORT: String(port),
        NODE_ENV: "production",
        // En producción estas dos son obligatorias (el panel se niega a arrancar
        // sin ellas, igual que en cPanel). Valores solo para esta prueba.
        ENCRYPTION_KEY: "verificar-encryption-key-solo-para-pruebas-0123456789",
        APP_URL: `http://localhost:${port}`,
        CORS_ORIGINS: `http://localhost:${port}`,
        API_URL: `http://localhost:${port}`,
        WEB_URL: `http://localhost:${port}`,
        // Carpetas de datos del paquete dentro del paquete (nada fuera).
        MEDIA_DIR: join(root, "deploy-cpanel", "data", "uploads"),
      };
      const app = background("node passenger-start.js", {
        cwd: join(root, "deploy-cpanel"),
        env,
        label: "el paquete cPanel",
        logName: "paquete",
      });
      try {
        await waitFor(`http://localhost:${port}/api/health/ready`, { proc: app, timeoutMs: 240_000 });
        await waitFor(`http://localhost:${port}/login`, {
          proc: app,
          check: (html) => html.includes('id="root"'),
        });
        await sh(`pnpm exec playwright test ${HUMO.join(" ")}`, {
          cwd: webDir,
          env: { ...pwEnv, NV_BASE_URL: `http://localhost:${port}`, NV_API_URL: `http://localhost:${port}/api` },
        });
      } finally {
        await app.stop();
      }
    },
  },
};

// ── ejecución ─────────────────────────────────────────────────────────────
const fmt = (ms) => (ms < 60_000 ? `${Math.round(ms / 1000)} s` : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`);
let stopping = false;
async function cleanup() {
  if (stopping) return;
  stopping = true;
  for (const c of children) {
    try {
      process.kill(-c.pid, "SIGKILL");
    } catch {
      try {
        c.kill("SIGKILL");
      } catch {
        /* nada */
      }
    }
  }
  await pgServer?.stop();
}
process.on("SIGINT", async () => {
  await cleanup();
  process.exit(130);
});

const started = Date.now();
console.log("── NV Marketing · verificación completa ─────────────────────");
console.log(`Pasos: ${wanted.join(" → ")}`);
if (skipped.length) console.log(`Saltados: ${skipped.join(", ")}`);

let prereqFailed = false;
for (const id of wanted) {
  const step = STEPS[id];
  const t0 = Date.now();
  if (prereqFailed) {
    results.push({ id, nombre: step.nombre, estado: "no corrió", ms: 0, detalle: "falló un paso previo obligatorio" });
    continue;
  }
  console.log(`\n▶ [${id}] ${step.nombre}`);
  try {
    if (NEEDS_DB.has(id)) await startPostgres();
    await step.run();
    results.push({ id, nombre: step.nombre, estado: "OK", ms: Date.now() - t0 });
    console.log(`✔ [${id}] OK (${fmt(Date.now() - t0)})`);
  } catch (e) {
    results.push({ id, nombre: step.nombre, estado: "FALLÓ", ms: Date.now() - t0, detalle: e.message });
    console.log(`✘ [${id}] FALLÓ: ${e.message}`);
    if (PREREQ.includes(id) || id === "build") prereqFailed = true;
  }
}
await cleanup();

const failed = results.filter((r) => r.estado !== "OK");
let commit = "";
try {
  commit = execSync("git rev-parse --short HEAD", { cwd: root }).toString().trim();
  if (execSync("git status --porcelain", { cwd: root }).toString().trim()) commit += " (+cambios sin commit)";
} catch {
  /* sin git */
}
const lines = [
  `# Verificación ${failed.length ? "FALLÓ" : "OK"}`,
  "",
  `Commit: ${commit || "?"} · ${new Date().toISOString()} · ${fmt(Date.now() - started)}`,
  "",
  "| Paso | Qué comprueba | Resultado | Tiempo |",
  "| --- | --- | --- | --- |",
  ...results.map((r) => `| ${r.id} | ${r.nombre} | ${r.estado === "OK" ? "✅ OK" : `❌ ${r.estado}`} | ${fmt(r.ms)} |`),
  ...skipped.map((s) => `| ${s} | ${STEPS[s].nombre} | ⏭️ saltado | – |`),
  ...(failed.length ? ["", "## Fallos", "", ...failed.map((r) => `- **${r.id}**: ${r.detalle}`)] : []),
  "",
];
writeFileSync(join(root, "verificacion-resultado.md"), lines.join("\n"));
console.log("\n" + lines.join("\n"));
console.log("(Resumen guardado en verificacion-resultado.md)");
process.exit(failed.length ? 1 : 0);
