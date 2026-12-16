// Patch the committed placeholder wrangler config with the real resource ids
// and names provisioned by setup -- cloudflare. Kept as a pure function so it can
// be unit-tested without a Cloudflare account.
//
// History: the original inline patch in cloudflare-phases.js only replaced the
// D1 database_id and the first KV id. When `--name` (or `--db-name` etc.) was
// used, the config kept the committed names (`openinspection`,
// `openinspection-db`, `openinspection-photos`) while the provisioned resources
// had custom names, so `wrangler d1 migrations apply <custom-name>` failed with
// "Couldn't find a D1 DB ... in your wrangler.jsonc". OAUTH_KV was never
// patched at all, leaving its placeholder id in every setup.

function escapeRe(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// All replacements use function-style replacers so a value containing `$&`,
// `$1`, etc. is inserted literally instead of as a replacement pattern.

/** Replace a field inside a specific binding block, identified by its binding name. */
function patchBindingField(toml, binding, field, value) {
    const bindingRe = new RegExp(
        `(\\{\\s*"binding"\\s*:\\s*"${escapeRe(binding)}"[\\s\\S]*?"${field}"\\s*:\\s*")[^"]*(")`,
    );
    return toml.replace(bindingRe, (full, prefix) => `${prefix}${value}"`);
}

/**
 * Replace a field by its key name, anchored to the first occurrence of a
 * quoted value after `"<key>":`. Unlike a global placeholder swap this cannot
 * hit a different field that happens to share the same placeholder value
 * (e.g. SINGLE_TENANT_ID and database_id are both all-zero UUIDs).
 */
function patchKeyFallback(toml, key, value) {
    const re = new RegExp(`("${escapeRe(key)}"\\s*:\\s*")[^"]*(")`);
    return toml.replace(re, (full, prefix) => `${prefix}${value}"`);
}

/**
 * Patch the top-level Worker `name` (the first `"name": "..."` — binding /
 * workflow / DO / rate-limiter names are nested and appear later).
 */
export function patchWorkerName(toml, workerName) {
    const re = /("name"\s*:\s*")[^"]*(")/;
    return toml.replace(re, (full, prefix) => `${prefix}${workerName}"`);
}

/**
 * @param {string} toml             contents of wrangler.local.jsonc
 * @param {object} config
 * @param {string} config.dbName    D1 database_name to set
 * @param {string} config.d1Id      D1 database_id to set
 * @param {string} config.kvId      TENANT_CACHE KV namespace id
 * @param {string} config.oauthKvId OAUTH_KV namespace id
 * @param {string} config.workerName Worker name (top-level `name`)
 * @param {string} config.bucketName R2 bucket_name for PHOTOS
 * Note: queue names (openinspection-word-export / openinspection-cron) are
 * deliberately account-shared and committed as-is — producer and consumer are
 * both declared here and used by saas and standalone alike. They must NOT be
 * renamed per deployment, so this function leaves them untouched.
 * @returns {string} patched contents
 */
export function patchWranglerConfig(toml, config) {
    const { dbName, d1Id, kvId, oauthKvId, workerName, bucketName } = config;
    let out = toml;

    out = patchWorkerName(out, workerName);

    // D1: name + id. Prefer the binding block; fall back to the field key so a
    // re-formatted config still patches the right field (never SINGLE_TENANT_ID).
    const beforeDbName = out;
    out = patchBindingField(out, 'DB', 'database_name', dbName);
    if (out === beforeDbName) out = patchKeyFallback(out, 'database_name', dbName);
    const beforeDbId = out;
    out = patchBindingField(out, 'DB', 'database_id', d1Id);
    if (out === beforeDbId) out = patchKeyFallback(out, 'database_id', d1Id);

    // KV: patch each binding by name so TENANT_CACHE and OAUTH_KV cannot be
    // swapped. OAUTH_KV is a hardcoded binding name required by the OAuth
    // provider; it needs its own namespace.
    const beforeTenant = out;
    out = patchBindingField(out, 'TENANT_CACHE', 'id', kvId);
    if (out === beforeTenant) out = patchBindingInArray(out, 'kv_namespaces', 'TENANT_CACHE', 'id', kvId);

    const beforeOauth = out;
    out = patchBindingField(out, 'OAUTH_KV', 'id', oauthKvId);
    if (out === beforeOauth) out = patchBindingInArray(out, 'kv_namespaces', 'OAUTH_KV', 'id', oauthKvId);

    // R2: patch the PHOTOS binding by name.
    const beforePhotos = out;
    out = patchBindingField(out, 'PHOTOS', 'bucket_name', bucketName);
    if (out === beforePhotos) out = patchKeyFallback(out, 'bucket_name', bucketName);

    return out;
}

/**
 * Last-resort fallback: inside an array of binding objects (e.g.
 * kv_namespaces), find the object whose `"binding"` equals the given name and
 * replace one of its fields. Locates by binding name — not by position — so a
 * reordered array can never give TENANT_CACHE the OAUTH_KV id or vice versa.
 */
function patchBindingInArray(toml, arrayKey, binding, field, value) {
    const arrayRe = new RegExp(`("${escapeRe(arrayKey)}"\\s*:\\s*\\[)([\\s\\S]*?)(\\])`);
    return toml.replace(arrayRe, (full, open, body, close) => {
        const bindingRe = new RegExp(`"binding"\\s*:\\s*"${escapeRe(binding)}"`);
        const fieldRe = new RegExp(`("${escapeRe(field)}"\\s*:\\s*")[^"]*(")`);
        // Match each top-level {...} object in the array, then patch only the
        // object whose binding name matches — independent of field order.
        const patchedBody = body.replace(/\{[^{}]*\}/g, (obj) => {
            if (!bindingRe.test(obj)) return obj;
            return obj.replace(fieldRe, (m, prefix) => `${prefix}${value}"`);
        });
        return `${open}${patchedBody}${close}`;
    });
}
