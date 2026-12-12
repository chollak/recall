import { expect, test } from "@playwright/test";

test("anonymous visitor is sent to login, can sign in and out", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("button", { name: "Войти через Telegram" })).toBeVisible();

  await page.getByRole("link", { name: /dev-пользователь/ }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText("Добро пожаловать в Recall")).toBeVisible();

  await page.getByRole("link", { name: "Люди" }).click();
  await expect(page.getByRole("heading", { name: "Люди" })).toBeVisible();

  await page.getByRole("link", { name: "Настройки" }).filter({ visible: true }).first().click();
  await page.getByRole("button", { name: "Выйти" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
});

test("Telegram login shows the bot deep link", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("button", { name: "Войти через Telegram" }).click();
  const link = page.getByRole("link", { name: "Открыть бота в Telegram" });
  await expect(link).toHaveAttribute("href", /^https:\/\/t\.me\/\w+\?start=login_[\w-]+$/);
});
