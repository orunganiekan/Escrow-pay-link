import { expect, test } from "@playwright/test";

test.describe("seller auth recovery pages", () => {
  for (const path of ["/forgot-password", "/reset-password"]) {
    test(`${path} is public`, async ({ page }) => {
      const res = await page.goto(path);
      expect(res?.status()).toBe(200);
      await expect(page).toHaveURL(path); // not bounced to /login by the proxy
    });
  }

  test("login links to forgot-password, carrying the typed email", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Email address").fill("seller@store.com");
    await page.getByRole("link", { name: "Forgot password?" }).click();
    await expect(page).toHaveURL("/forgot-password?email=seller%40store.com");
    await expect(page.getByRole("heading", { level: 1, name: "Forgot your password?" })).toBeVisible();
    await expect(page.getByLabel("Email address")).toHaveValue("seller@store.com");
  });

  test("login offers passwordless email-code sign-in", async ({ page }) => {
    await page.goto("/login");
    await page.getByRole("tab", { name: "Email me a code" }).click();
    await expect(page.getByLabel("Password")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Send me a sign-in code/ })).toBeVisible();
  });

  test("signup stays email + password only", async ({ page }) => {
    await page.goto("/signup");
    await expect(page.getByRole("tab", { name: "Email me a code" })).toHaveCount(0);
    await expect(page.getByLabel("Password")).toBeVisible();
  });

  test("reset-password without a valid token asks for a new link", async ({ page }) => {
    await page.goto("/reset-password?error=INVALID_TOKEN");
    await expect(page.getByRole("heading", { level: 1, name: "This link has expired" })).toBeVisible();
    await expect(page.getByRole("link", { name: /Request a new link/ })).toHaveAttribute("href", "/forgot-password");
  });

  test("reset-password with a token shows the new-password form", async ({ page }) => {
    await page.goto("/reset-password?token=abc123");
    await expect(page.getByRole("heading", { level: 1, name: "Choose a new password" })).toBeVisible();
    await expect(page.getByLabel("New password", { exact: true })).toBeVisible();
    await expect(page.getByLabel("Confirm new password")).toBeVisible();
  });
});
