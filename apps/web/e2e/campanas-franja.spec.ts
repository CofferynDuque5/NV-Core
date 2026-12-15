import { expect, test } from "@playwright/test";

import { API, PASSWORD } from "./helpers";

const stamp = Date.now();

/** A new account with its own brand, signed in on `page`. */
async function brand(page: import("@playwright/test").Page, tag: string) {
  const email = `e2e_${tag}_${stamp}@nv.tv`;
  const res = await page.request.post(`${API}/auth/register`, {
    data: { name: "E2E Franja", email, password: PASSWORD, acceptTerms: true },
  });
  expect(res.ok()).toBeTruthy();
  const { accessToken } = (await res.json()) as { accessToken: string };
  const auth = { Authorization: `Bearer ${accessToken}` };
  const created = await page.request.post(`${API}/workspaces`, {
    headers: auth,
    data: { name: `Franja ${tag} ${stamp}`, kind: "creative", accent: "#5F86F2" },
  });
  expect(created.ok()).toBeTruthy();
  const { slug } = (await created.json()) as { slug: string };
  await page.goto("/login", { waitUntil: "networkidle" });
  await page.fill("#email", email);
  await page.fill("#password", PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/(w|onboarding)\//, { timeout: 20000 }).catch(() => undefined);
  return { slug, auth };
}

test("campaña: horario recomendado de 3 horas que no choca con otra campaña", async ({ page }) => {
  const { slug: WS, auth } = await brand(page, "franja");
  // Another campaign already owns 19:00–22:00.
  const first = await page.request.post(`${API}/workspaces/${WS}/campaigns`, {
    headers: auth,
    data: {
      name: "Noche",
      status: "borrador",
      channels: ["fb"],
      message: "Hola",
      scheduleType: "daily",
      scheduleTimes: ["19:00"],
      scheduleAt: "19:00",
      sendWindow: "19:00",
    },
  });
  expect(first.ok()).toBeTruthy();

  await page.goto(`/w/${WS}/campanas`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Nueva campaña" }).first().click();
  await page.fill("#cp-name", "Mediodía");
  await page.fill("#cp-message", "Hola, mira nuestra promo");
  await page.getByRole("button", { name: "Facebook" }).click();
  await page.getByRole("button", { name: "Diario", exact: true }).click();
  await page.getByRole("button", { name: "Recomendar franja" }).click();
  const field = page.getByTestId("send-window");
  // 19:00 is taken by «Noche» → the next best slot, at lunch.
  await expect(page.getByTestId("send-window-label")).toHaveText("12:00 PM – 3:00 PM");
  await expect(field).toContainText("No choca con ninguna otra campaña");
  await expect(field).toContainText("«Noche» 7:00 PM – 10:00 PM");
  await page.getByLabel("Envíos dentro de la franja").selectOption("3");
  await expect(field).toContainText("12:00 PM, 1:00 PM, 2:00 PM");
  await page.getByRole("button", { name: "Crear campaña" }).click();
  await expect(page.locator("body")).toContainText("franja 12:00 PM–3:00 PM", { timeout: 10000 });

  const list = await page.request.get(`${API}/workspaces/${WS}/campaigns`, { headers: auth });
  const body = (await list.json()) as { items: { id: string; name: string; sendWindow: string | null; scheduleTimes: string[] }[] };
  const mid = body.items.find((c) => c.name === "Mediodía")!;
  expect(mid).toMatchObject({ sendWindow: "12:00", scheduleTimes: ["12:00", "13:00", "14:00"] });

  // The server refuses a slot that overlaps another campaign's slot.
  const clash = await page.request.patch(`${API}/workspaces/${WS}/campaigns/${mid.id}`, {
    headers: auth,
    data: { sendWindow: "18:00", scheduleTimes: ["18:00"], scheduleAt: "18:00" },
  });
  expect(clash.status()).toBe(400);
  expect(await clash.text()).toContain("Noche");
});
