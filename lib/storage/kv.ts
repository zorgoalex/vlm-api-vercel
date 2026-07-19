const configuredPath = Deno.env.get("KV_PATH")?.trim();

/**
 * Shared KV connection.
 *
 * Deno Deploy injects the database attached to the active timeline when no
 * path is supplied. Local and Docker deployments can use a persistent SQLite
 * file by setting KV_PATH.
 */
export const kv = await Deno.openKv(configuredPath || undefined);
