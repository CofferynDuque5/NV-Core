import { devices, expect, test } from "@playwright/test";

import { API, PASSWORD } from "./helpers";

// iPhone 13 screen, touch and user agent (Chromium engine, as in CI).
const { defaultBrowserType: _engine, ...iphone } = devices["iPhone 13"];
test.use(iphone);

const stamp = Date.now();
const email = `e2e_movil_${stamp}@nv.tv`;

test("teléfono: menú inferior, chat a pantalla completa y avisos que aparecen solos", async ({ page }) => {
  const res = await page.request.post(`${API}/auth/register`, {
    data: { name: "E2E Móvil", email, password: PASSWORD, acceptTerms: true },
  });
  expect(res.ok()).toBeTruthy();
  const { accessToken } = (await res.json()) as { accessToken: string };
  const auth = { Authorization: `Bearer ${accessToken}` };
  const created = await page.request.post(`${API}/workspaces`, {
    headers: auth,
    data: { name: `Movil ${stamp}`, kind: "creative", accent: "#5F86F2" },
  });
  expect(created.ok()).toBeTruthy();
  const { slug: WS } = (await created.json()) as { slug: string };
  const conv = await page.request.post(`${API}/workspaces/${WS}/inbox/conversations`, {
    headers: auth,
    data: { channel: "wa", contactName: "Ana Móvil", contactHandle: "+584125550101" },
  });
  expect(conv.ok(), `crear chat → ${conv.status()}`).toBeTruthy();

  await page.goto("/login", { waitUntil: "networkidle" });
  await page.fill("#email", email);
  await page.fill("#password", PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/(w|onboarding)\//, { timeout: 20000 }).catch(() => undefined);

  await page.goto(`/w/${WS}/dashboard`, { waitUntil: "networkidle" });
  const bar = page.getByTestId("mobile-tab-bar");
  await expect(bar).toBeVisible();
  await bar.getByRole("link", { name: "Inbox" }).click();
  await page.waitForURL(`**/w/${WS}/inbox`);

  // Phone: the list, then the chat alone (with «volver»), never both stacked.
  const search = page.getByPlaceholder(/Buscar por nombre, etiqueta o mensaje/);
  await page.getByText("Ana Móvil").first().click();
  await expect(page.getByTestId("inbox-back")).toBeVisible();
  await expect(search).toBeHidden();
  await page.getByTestId("inbox-back").click();
  await expect(search).toBeVisible();

  // «Menú» opens everything else.
  await bar.getByRole("button", { name: "Menú" }).click();
  await expect(page.getByRole("link", { name: "Grupos" }).first()).toBeVisible();
  await page.keyboard.press("Escape");

  // No page scrolls sideways.
  for (const m of ["dashboard", "campanas", "contactos", "inbox", "grupos", "calendario"]) {
    await page.goto(`/w/${WS}/${m}`, { waitUntil: "networkidle" });
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(wide, `${m} se sale de la pantalla`).toBeLessThanOrEqual(1);
  }

  // A notice that arrives while the panel is open pops up by itself.
  await page.goto(`/w/${WS}/dashboard`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);
  const pay = await page.request.post(`${API}/workspaces/${WS}/payments`, {
    headers: auth,
    data: { concept: "Plan Pro móvil", amount: 19, currency: "USD" },
  });
  expect(pay.ok(), `cobro → ${pay.status()}`).toBeTruthy();
  const { id: payId } = (await pay.json()) as { id: string };
  const moved = await page.request.patch(`${API}/workspaces/${WS}/payments/${payId}`, {
    headers: auth,
    data: { status: "por_verificar", reference: "123456" },
  });
  expect(moved.ok(), `por verificar → ${moved.status()}`).toBeTruthy();
  await expect(page.getByText("Cobro por verificar: Plan Pro móvil").first()).toBeVisible({ timeout: 35000 });

  // «Ver» opens the panel; tapping the notice takes you to Cobros and marks it read.
  await page.getByRole("button", { name: "Ver", exact: true }).first().click();
  await page.getByTestId("notice-item").filter({ hasText: "Plan Pro móvil" }).getByRole("button").first().click();
  await page.waitForURL(`**/w/${WS}/cobros`);
  const list = await page.request.get(`${API}/workspaces/${WS}/notifications`, { headers: auth });
  const notes = (await list.json()) as { title: string; read: boolean }[];
  expect(notes.find((n) => n.title.includes("Plan Pro móvil"))?.read).toBe(true);
});
