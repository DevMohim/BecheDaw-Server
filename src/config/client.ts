import "dotenv/config";

const DEFAULT_DEV_CLIENT_URL = "http://localhost:3000";

/**
 * Parses a comma-separated list of client origins into normalized origins
 * (`scheme://host[:port]`, no trailing slash or path). Invalid entries are
 * ignored so a typo in one origin cannot take the whole API down.
 */
export const parseOriginList = (value: string | undefined): string[] => {
  if (!value) return [];

  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .flatMap((entry) => {
      try {
        return [new URL(entry).origin];
      } catch {
        return [];
      }
    });
};

/**
 * Explicit CORS allowlist. `CLIENT_URL` is the primary variable and may hold
 * multiple comma-separated origins (e.g. production domain + localhost).
 * `NEXT_PUBLIC_CLIENT_URL` is kept as a legacy fallback. In non-production
 * environments an empty allowlist falls back to the local Next.js dev server.
 */
export const getClientOrigins = (): string[] => {
  const origins = new Set<string>([
    ...parseOriginList(process.env.CLIENT_URL),
    ...parseOriginList(process.env.NEXT_PUBLIC_CLIENT_URL),
    ...parseOriginList(process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : undefined),
  ]);

  if (origins.size === 0 && process.env.NODE_ENV !== "production") {
    origins.add(DEFAULT_DEV_CLIENT_URL);
  }

  // Local development is often opened via 127.0.0.1 or another port.
  if (process.env.NODE_ENV !== "production") {
    for (const origin of [...origins]) {
      try {
        const url = new URL(origin);
        if (url.hostname === "localhost") {
          origins.add(`${url.protocol}//127.0.0.1${url.port ? `:${url.port}` : ""}`);
        } else if (url.hostname === "127.0.0.1") {
          origins.add(`${url.protocol}//localhost${url.port ? `:${url.port}` : ""}`);
        }
      } catch {
        // Ignore invalid entries.
      }
    }
  }

  return [...origins];
};

/**
 * Primary public client URL, used for Stripe success/cancel redirects.
 * Always returns the first allowlisted origin. Throws in production when no
 * origin is configured so misconfiguration is caught immediately.
 */
export const getPrimaryClientUrl = (): string => {
  const [primary] = getClientOrigins();
  if (primary) return primary;

  if (process.env.NODE_ENV === "production") {
    throw new Error("Missing CLIENT_URL. Configure the deployed client origin.");
  }

  return DEFAULT_DEV_CLIENT_URL;
};
