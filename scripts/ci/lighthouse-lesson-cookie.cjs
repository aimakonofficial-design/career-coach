// Lighthouse CI runs this before each address of lighthouserc.lesson.json (plan item LH0):
// the browser gets the session scripts/ci/lighthouse-lesson.ts made. The token is taken from
// the environment once, when loaded, and removed from it: Lighthouse processes started later
// do not get it (the browser, started just before, does). `browser` is from the puppeteer-core
// Lighthouse depends on, found through pnpm's hoisting; without it the step fails.
const token = process.env.LIGHTHOUSE_SESSION_TOKEN;
delete process.env.LIGHTHOUSE_SESSION_TOKEN;

module.exports = async (browser, { url }) => {
  if (!token)
    throw new Error(
      "No session: run Lighthouse on the lesson page with scripts/ci/lighthouse-lesson.ts",
    );
  await browser.setCookie({
    name: "authjs.session-token",
    value: token,
    url: new URL(url).origin,
    httpOnly: true,
    sameSite: "Lax",
  });
};
