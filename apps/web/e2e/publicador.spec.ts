import { expect, test } from "@playwright/test";

import { API, PASSWORD } from "./helpers";

const stamp = Date.now();

/** A new account with its own brand (Owner), signed in on `page`. */
async function brand(page: import("@playwright/test").Page) {
  const email = `e2e_publicador_${stamp}@nv.tv`;
  const res = await page.request.post(`${API}/auth/register`, {
    data: { name: "E2E Publicador", email, password: PASSWORD, acceptTerms: true },
  });
  expect(res.ok()).toBeTruthy();
  const { accessToken } = (await res.json()) as { accessToken: string };
  const created = await page.request.post(`${API}/workspaces`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    data: { name: `Publicador ${stamp}`, kind: "creative", accent: "#5F86F2" },
  });
  expect(created.ok()).toBeTruthy();
  const { slug } = (await created.json()) as { slug: string };
  await page.goto("/login", { waitUntil: "networkidle" });
  await page.fill("#email", email);
  await page.fill("#password", PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/(w|onboarding)\//, { timeout: 20000 }).catch(() => undefined);
  return slug;
}

test("NV Publicador: n8n propone, apruebo en el panel y queda el historial con el enlace", async ({ page }) => {
  const WS = await brand(page);
  await page.goto(`/w/${WS}/publicador`, { waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { name: "NV Publicador" })).toBeVisible();
  await expect(page.getByTestId("publisher-connect-hint")).toBeVisible();

  // Create the key for n8n (shown once).
  await page.getByRole("button", { name: "Conectar n8n" }).click();
  await expect(page.getByTestId("publisher-endpoint")).toContainText("/api/publicador");
  await page.getByRole("button", { name: "Crear llave" }).click();
  const key = (await page.getByTestId("publisher-new-key").innerText()).trim();
  expect(key).toMatch(/^nvp_/);
  await expect(page.getByTestId("publisher-snippet")).toContainText(key);
  await page.keyboard.press("Escape");

  // Without the key n8n can't get in; with it, it sends two proposals.
  const n8n = { Authorization: `Bearer ${key}` };
  const denied = await page.request.post(`${API}/publicador/propuestas`, { data: {} });
  expect(denied.status()).toBe(401);
  const propose = (clave: string, nombre: string) =>
    page.request.post(`${API}/publicador/propuestas`, {
      headers: n8n,
      data: {
        flujo: "facebook-instagram",
        clave,
        nombre,
        url: `https://${clave}.example.com`,
        texto: `🛠️ Herramienta gratis: ${nombre}\n\nOrganiza tus notas sin pagar.\n🔗 https://${clave}.example.com`,
        informe: "Licencia MIT · la web abre · no es lista de espera",
        redes: ["Facebook", "Instagram"],
      },
    });
  const first = await propose("notas", "Notas Libres");
  expect(first.status()).toBe(201);
  const { id, decidida } = (await first.json()) as { id: string; decidida: boolean };
  expect(decidida).toBe(false);
  expect((await propose("pizarra", "Pizarra Abierta")).status()).toBe(201);

  await page.reload({ waitUntil: "networkidle" });
  await expect(page.getByTestId("publisher-connect-hint")).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Por revisar (2)" })).toBeVisible();
  const card = page.getByTestId("publisher-proposal").filter({ hasText: "Notas Libres" });
  await expect(card).toContainText("Organiza tus notas sin pagar.");
  await expect(card).toContainText("Vence en 24 h");

  await card.getByRole("button", { name: "Aprobar y publicar Notas Libres" }).click();
  await expect(page.getByText("«Notas Libres» aprobada. n8n la publica en unos minutos.")).toBeVisible();
  await expect(page.getByRole("tab", { name: "Por revisar (1)" })).toBeVisible();

  // Discard the other one (with confirmation).
  await page.getByRole("button", { name: "Descartar Pizarra Abierta" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Descartar" }).click();
  await expect(page.getByRole("tab", { name: "Por revisar (0)" })).toBeVisible();

  // n8n reads the answer with the same shape as Telegram's and reports the results.
  const answer = await page.request.get(`${API}/publicador/propuestas/${id}`, { headers: n8n });
  expect(await answer.json()).toMatchObject({ estado: "aprobada", decidida: true, data: { approved: true } });
  for (const [red, enlace] of [
    ["Facebook", "https://www.facebook.com/123/posts/456"],
    ["Instagram", "https://www.instagram.com/p/abc/"],
  ]) {
    const r = await page.request.post(`${API}/publicador/resultados`, {
      headers: n8n,
      data: { id, flujo: "facebook-instagram", clave: "notas", red, ok: true, enlace },
    });
    expect(r.ok()).toBeTruthy();
  }

  await page.reload({ waitUntil: "networkidle" });
  await page.getByRole("tab", { name: /Historial/ }).click();
  const done = page.getByTestId("publisher-history-item").filter({ hasText: "Notas Libres" });
  await expect(done.getByTestId("publisher-status")).toHaveText("Publicada");
  await expect(done.getByRole("link", { name: "Ver en Instagram" })).toHaveAttribute(
    "href",
    "https://www.instagram.com/p/abc/",
  );
  const discarded = page.getByTestId("publisher-history-item").filter({ hasText: "Pizarra Abierta" });
  await expect(discarded.getByTestId("publisher-status")).toHaveText("Descartada");

  // It is in the sidebar too.
  await expect(page.getByRole("link", { name: "NV Publicador" }).first()).toBeVisible();
});
