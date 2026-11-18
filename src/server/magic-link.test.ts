import { mkdtemp, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { localeFromMagicLink, renderMagicLinkEmail, sendMagicLink } from "./magic-link";

const link = (callback: string) =>
  `http://localhost:3000/api/auth/callback/resend?callbackUrl=${encodeURIComponent(callback)}&token=t&email=a%40b.c`;

describe("localeFromMagicLink", () => {
  it("reads the locale from an absolute or relative callbackUrl", () => {
    expect(localeFromMagicLink(link("http://localhost:3000/ru"))).toBe("ru");
    expect(localeFromMagicLink(link("/uz/path"))).toBe("uz");
  });

  it("falls back to English", () => {
    expect(localeFromMagicLink(link("/de"))).toBe("en");
    expect(localeFromMagicLink("http://localhost:3000/x")).toBe("en");
    expect(localeFromMagicLink("not a url")).toBe("en");
  });
});

describe("renderMagicLinkEmail", () => {
  it("localises the subject and escapes the link in HTML", () => {
    const url = 'http://x/?a=1&b="2"';
    const email = renderMagicLinkEmail(url, "ru");
    expect(email.subject).toBe("Ссылка для входа");
    expect(email.text).toContain(url);
    expect(email.html).toContain("a=1&amp;b=&quot;2&quot;");
  });
});

describe("sendMagicLink", () => {
  const message = { identifier: "a@b.c", url: link("/ru") };

  it("logs the link on a local stage with no API key", async () => {
    const log = vi.fn();
    const fetchImpl = vi.fn();
    await sendMagicLink(message, { allowLocalDelivery: true, log, fetchImpl });
    expect(log).toHaveBeenCalledWith(expect.stringContaining(message.url));
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("writes the link to MAGIC_LINK_DIR on a local stage", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ml-"));
    await sendMagicLink(message, { allowLocalDelivery: true, magicLinkDir: dir, log: vi.fn() });
    expect(await readFile(path.join(dir, "a%40b.c.txt"), "utf8")).toBe(message.url);
  });

  it("never writes or logs the link outside a local stage", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ml-"));
    const log = vi.fn();
    await expect(
      sendMagicLink(message, { allowLocalDelivery: false, magicLinkDir: dir, log }),
    ).rejects.toThrow(/AUTH_RESEND_KEY/);
    expect(await readdir(dir)).toEqual([]);
    expect(log).not.toHaveBeenCalled();
  });

  it("requires a from address when sending", async () => {
    await expect(
      sendMagicLink(message, { allowLocalDelivery: false, apiKey: "k" }),
    ).rejects.toThrow(/EMAIL_FROM/);
  });

  it("posts a localised email to Resend", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    await sendMagicLink(message, {
      allowLocalDelivery: false,
      apiKey: "k",
      from: "App <a@x.y>",
      fetchImpl,
    });
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer k");
    const body = JSON.parse(String(init.body)) as Record<string, string>;
    expect(body).toMatchObject({ from: "App <a@x.y>", to: "a@b.c", subject: "Ссылка для входа" });
  });

  it("surfaces a Resend failure", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: false, status: 422 });
    await expect(
      sendMagicLink(message, { allowLocalDelivery: false, apiKey: "k", from: "a@x.y", fetchImpl }),
    ).rejects.toThrow(/422/);
  });
});
