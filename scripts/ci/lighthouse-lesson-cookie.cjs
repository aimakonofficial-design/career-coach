// Lighthouse CI runs this before it audits each address of lighthouserc.lesson.json (plan
// item LH0): it gives the browser the session that scripts/ci/lighthouse-lesson.ts made. The
// token is read from this process's environment and goes nowhere but the browser's cookie.
module.exports = async (browser, { url }) => {
  const value = process.env.LIGHTHOUSE_SESSION_TOKEN;
  if (!value)
    throw new Error(
      "No session: run Lighthouse on the lesson page with scripts/ci/lighthouse-lesson.ts",
    );
  await browser.setCookie({
    name: "authjs.session-token",
    value,
    url: new URL(url).origin,
    httpOnly: true,
    sameSite: "Lax",
  });
};
