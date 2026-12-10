// Lighthouse CI runs this before each address of lighthouserc.lesson.json (plan item LH0):
// the browser gets the session scripts/ci/lighthouse-lesson.ts made. The token is taken from
// the environment once, when loaded, and removed from it: Lighthouse processes started later
// do not get it (the browser, started just before, does). `browser` is from the puppeteer-core
// Lighthouse depends on, found through pnpm's hoisting; without it the step fails.
// Then the server answers the address once before it is measured (issue #175; the architect's
// ruling of 2026-12-09): run 1 measured a server process that had served nothing yet. The
// warm-up asks the server only, from Node; the browser opens nothing.
const token = process.env.LIGHTHOUSE_SESSION_TOKEN;
delete process.env.LIGHTHOUSE_SESSION_TOKEN;

module.exports = async (browser, { url }) => {
  if (!token)
    throw new Error(
      "No session: run Lighthouse on the lesson page with scripts/ci/lighthouse-lesson.ts",
    );
  const address = new URL(url);
  await browser.setCookie({
    name: "authjs.session-token",
    value: token,
    url: address.origin,
    httpOnly: true,
    sameSite: "Lax",
  });
  // The session goes only to the address's own origin; only the path is ever printed.
  const asked = (target) =>
    fetch(target, { headers: { cookie: `authjs.session-token=${token}` }, redirect: "manual" });
  const page = await asked(address);
  await page.arrayBuffer();
  if (page.status !== 200)
    throw new Error(`Warm-up: ${address.pathname} answered ${page.status}, not 200`);
  // A lesson's page calls its tests route once it is up: any answer loads the route's code.
  const lesson = /^\/([a-z]{2})\/courses\/([^/]+)\/lessons\/(\d+)$/.exec(address.pathname);
  if (lesson) {
    const [, locale, course, n] = lesson;
    const tests = `/api/courses/${course}/lessons/${n}/tests?locale=${locale}`;
    await (await asked(new URL(tests, address.origin))).arrayBuffer();
  }
};
