import NextAuth from "next-auth";
import type { Provider } from "next-auth/providers";
import Google from "next-auth/providers/google";
import Resend from "next-auth/providers/resend";
import { PrismaAdapter } from "@auth/prisma-adapter";
import { cookies } from "next/headers";
import { SIGNED_OUT, signedOutCookie } from "@/runner/drafts";
import { db } from "./db";
import { getEnv, isLocalStage } from "./env";
import { sendMagicLink } from "./magic-link";
import { subscriptionsRepo } from "./repositories/subscriptions";
import { signInLimit } from "./sign-in-limit";

export function isGoogleEnabled(): boolean {
  const env = getEnv();
  return Boolean(env.AUTH_GOOGLE_ID && env.AUTH_GOOGLE_SECRET);
}

export const { handlers, auth, signIn, signOut } = NextAuth(() => {
  const env = getEnv();

  const providers: Provider[] = [
    Resend({
      // The provider insists on a key; real delivery is decided in sendMagicLink.
      apiKey: env.AUTH_RESEND_KEY ?? "unset",
      from: env.EMAIL_FROM,
      // The sign-in limit sits here, where the email is sent, so a request straight to
      // Auth.js's endpoint is limited too. `identifier` is already normalised by Auth.js.
      sendVerificationRequest: async ({ identifier, url, request }) => {
        if ((await signInLimit(db, identifier, request.headers)) === "drop") return;
        await sendMagicLink(
          { identifier, url },
          {
            allowLocalDelivery: isLocalStage(env),
            apiKey: env.AUTH_RESEND_KEY,
            from: env.EMAIL_FROM,
            magicLinkDir: env.MAGIC_LINK_DIR,
          },
        );
      },
    }),
  ];
  if (isGoogleEnabled()) {
    providers.push(Google({ clientId: env.AUTH_GOOGLE_ID, clientSecret: env.AUTH_GOOGLE_SECRET }));
  }

  return {
    adapter: PrismaAdapter(db),
    session: { strategy: "database" },
    trustHost: true,
    providers,
    pages: { signIn: "/sign-in", verifyRequest: "/check-email", error: "/sign-in" },
    callbacks: {
      session({ session, user }) {
        session.user.id = user.id;
        return session;
      },
    },
    events: {
      async createUser({ user }) {
        if (user.id) await subscriptionsRepo(db, user.id).ensureFree();
      },
      // The sign-in page, where sign-out leads, then clears what the device keeps of the
      // learner: drafts and console output (plan 4.4). Not a secret, so readable there.
      async signOut() {
        (await cookies()).set(SIGNED_OUT, "1", signedOutCookie(env.APP_ORIGIN));
      },
      // A sign-in ends the marker, so that a later visit to the sign-in page clears nothing
      // (security R1 on #166), removed with the attributes it was set with.
      async signIn() {
        (await cookies()).set(SIGNED_OUT, "", { ...signedOutCookie(env.APP_ORIGIN), maxAge: 0 });
      },
    },
  };
});
