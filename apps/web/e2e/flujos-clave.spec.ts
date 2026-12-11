import { expect, test } from "@playwright/test";

import { API, PASSWORD } from "./helpers";

/**
 * Flujos clave — la prueba de humo de lo que el negocio usa todos los días.
 *
 * Una sola marca nueva (como la crea un cliente) recorre: conexión de WhatsApp,
 * Inbox, grupos, campañas (incluido el «no se puede enviar todavía» honesto),
 * Tienda, Cobros, informes y el plan. En todo el recorrido:
 *   - ninguna pantalla puede romperse (error sin atrapar o «Algo salió mal»),
 *   - ninguna llamada a la API puede responder 5xx.
 *
 * También se corre contra el PAQUETE de cPanel ya armado (pnpm verificar →
 * paso «paquete»), para que lo que se entrega sea lo mismo que se probó.
 */
const stamp = Date.now();
const email = `e2e_flujos_${stamp}@nv.tv`;

test("flujos clave: WhatsApp, Inbox, grupos, campañas, Tienda, Cobros, informes y plan", async ({ page }) => {
  test.setTimeout(180_000);

  // Red de seguridad para todo el recorrido.
  const pageErrors: string[] = [];
  const serverErrors: string[] = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));
  page.on("response", (res) => {
    if (res.status() >= 500 && res.url().includes("/api/")) serverErrors.push(`${res.status()} ${res.url()}`);
  });

  // ── Cuenta + marca nueva (como un cliente real) ──────────────────────────
  const reg = await page.request.post(`${API}/auth/register`, {
    data: { name: "E2E Flujos", email, password: PASSWORD, acceptTerms: true },
  });
  expect(reg.ok(), `registro → ${reg.status()}`).toBeTruthy();
  const { accessToken } = (await reg.json()) as { accessToken: string };
  const auth = { Authorization: `Bearer ${accessToken}` };
  const created = await page.request.post(`${API}/workspaces`, {
    headers: auth,
    data: { name: `Flujos ${stamp}`, kind: "creative", accent: "#5F86F2" },
  });
  expect(created.ok(), `crear marca → ${created.status()}`).toBeTruthy();
  const { slug: WS } = (await created.json()) as { slug: string };
  const api = (path: string) => `${API}/workspaces/${WS}${path}`;

  await page.goto("/login", { waitUntil: "networkidle" });
  await page.fill("#email", email);
  await page.fill("#password", PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/(w|onboarding)\//, { timeout: 20_000 }).catch(() => undefined);

  const open = async (route: string) => {
    const before = pageErrors.length;
    await page.goto(`/w/${WS}/${route}`, { waitUntil: "networkidle" });
    await expect(page.locator("#main-content")).toBeVisible({ timeout: 15_000 });
    await expect(page.locator("#main-content")).not.toBeEmpty();
    await expect(page.locator("body")).not.toContainText("Algo salió mal");
    expect(pageErrors.slice(before), `error en /${route}`).toEqual([]);
  };

  // ── 1. Panel ─────────────────────────────────────────────────────────────
  await open("dashboard");

  // ── 2. WhatsApp: estado real (sin conectar) y la pantalla de conexiones ──
  const status = await page.request.get(api("/whatsapp/status"), { headers: auth });
  expect(status.ok(), `estado WhatsApp → ${status.status()}`).toBeTruthy();
  const lines = await page.request.get(api("/whatsapp/lines"), { headers: auth });
  expect(await lines.json()).toEqual([expect.objectContaining({ line: 1, status: "disconnected" })]);
  await open("conexiones");
  await expect(page.locator("body")).toContainText("WhatsApp");

  // ── 3. Inbox: lista vacía, sin errores ───────────────────────────────────
  const convs = await page.request.get(api("/inbox/conversations"), { headers: auth });
  expect(convs.ok(), `inbox → ${convs.status()}`).toBeTruthy();
  await open("inbox");

  // ── 4. Grupos ────────────────────────────────────────────────────────────
  const group = await page.request.post(api("/groups"), {
    headers: auth,
    data: { name: `Ventas Flujos ${stamp}`, members: 30 },
  });
  expect(group.ok(), `crear grupo → ${group.status()}`).toBeTruthy();
  const { id: groupId } = (await group.json()) as { id: string };
  await open("grupos");
  await expect(page.locator("#main-content")).toContainText(`Ventas Flujos ${stamp}`);

  // ── 5. Campañas: se crea, y enviar SIN WhatsApp dice por qué no (nunca un
  //       falso «enviado») ──────────────────────────────────────────────────
  const camp = await page.request.post(api("/campaigns"), {
    headers: auth,
    data: { name: `Promo Flujos ${stamp}`, message: "Hola {{grupo}}", targetGroups: [groupId] },
  });
  expect(camp.status(), `crear campaña → ${camp.status()}`).toBe(201);
  const { id: campId } = (await camp.json()) as { id: string };
  const run = await page.request.post(api(`/campaigns/${campId}/run`), { headers: auth });
  expect(run.status(), "enviar sin WhatsApp debe negarse con motivo").toBe(400);
  expect(JSON.stringify(await run.json())).toContain("No se puede enviar todavía");
  const logs = await page.request.get(api(`/campaigns/${campId}/logs`), { headers: auth });
  expect(logs.ok()).toBeTruthy();
  const sent = ((await logs.json()) as { status?: string }[]).filter((l) => l.status === "ok");
  expect(sent, "no debe quedar ningún envío marcado como hecho").toEqual([]);
  await open("campanas");
  await expect(page.locator("#main-content")).toContainText(`Promo Flujos ${stamp}`);

  // ── 6. Tienda ────────────────────────────────────────────────────────────
  const product = await page.request.post(api("/products"), {
    headers: auth,
    data: { name: `Combo Flujos ${stamp}`, prices: { USD: "5" }, stock: 3 },
  });
  expect(product.ok(), `crear producto → ${product.status()}`).toBeTruthy();
  await open("tienda");
  await expect(page.locator("#main-content")).toContainText(`Combo Flujos ${stamp}`);

  // ── 7. Cobros ────────────────────────────────────────────────────────────
  const payment = await page.request.post(api("/payments"), {
    headers: auth,
    data: { concept: `Cobro Flujos ${stamp}`, amount: 12.5, currency: "USD" },
  });
  expect(payment.ok(), `crear cobro → ${payment.status()}`).toBeTruthy();
  await open("cobros");
  await expect(page.locator("#main-content")).toContainText(`Cobro Flujos ${stamp}`);

  // ── 8. Informes ──────────────────────────────────────────────────────────
  const week = await page.request.get(api("/reports/weekly/actual"), { headers: auth });
  expect(week.ok(), `informe semanal → ${week.status()}`).toBeTruthy();
  await open("informes");

  // ── 9. Plan / prueba gratis ──────────────────────────────────────────────
  const access = await page.request.get(api("/access"), { headers: auth });
  expect(access.ok(), `acceso/plan → ${access.status()}`).toBeTruthy();
  await open("plan");

  // ── Nada se rompió en el camino ──────────────────────────────────────────
  expect(pageErrors, "errores de JavaScript en el recorrido").toEqual([]);
  expect(serverErrors, "respuestas 5xx de la API en el recorrido").toEqual([]);
});

