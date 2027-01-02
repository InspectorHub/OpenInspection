/**
 * Turn a configured base URL into the value recorded as the destination of an
 * AI call.
 *
 * WHAT IS DROPPED, AND WHY IT IS DROPPED STRUCTURALLY. `URL.origin` and
 * `URL.pathname` do not include userinfo, query or fragment — that is the
 * definition of those properties, not a filter applied to them. A base URL may
 * legally carry `user:password@`, and the endpoint at which a workspace saves
 * one validates only its length, so a verbatim copy could put a credential into
 * `ai_call_provenance` — a table the assurance export hands out.
 *
 * WHAT IS KEPT, AND WHY. The path stays: some backends encode a processing
 * region or a project in it, and the region is precisely the fact this column
 * exists to answer ("where is inspection text processed", CLAUDE.md on
 * `AI_BASE_URL`). The cost is that a path may itself be an identifier, which is
 * why the assurance export's reviewers see it.
 *
 * A trailing slash is removed so one destination records one way; `https://h/v1`
 * and `https://h/v1/` are the same endpoint and `chatCompletionsUrl` already
 * treats them alike.
 *
 * `'unparseable'` rather than a throw or a verbatim copy: this runs on the AI
 * path, where an exception would turn a configuration problem into a refused
 * call, and it reads values stored before the save endpoint validated anything.
 * It mirrors `deriveProviderId`, which answers `'unknown'` for the same reason.
 */
export function normaliseEndpoint(baseUrl: string): string {
    try {
        const url = new URL(baseUrl);
        return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
    } catch {
        return 'unparseable';
    }
}

/**
 * Whether an AI base URL may carry the workspace's key (and, for
 * nameplate reads, inspection photos). HTTPS anywhere; plain HTTP only
 * to loopback/private/LAN hosts, where a self-hosted Ollama/vLLM on the
 * workspace's own network is a supported setup. Public cleartext would
 * send the bearer key and photos unencrypted.
 */
export function isAllowedAiBaseUrl(baseUrl: string): boolean {
    let url: URL;
    try {
        url = new URL(baseUrl);
    } catch {
        return false;
    }
    if (url.protocol === 'https:') return true;
    if (url.protocol !== 'http:') return false;
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (host === 'localhost' || host.endsWith('.local')
        || (!host.includes('.') && !host.includes(':'))) {
        return true;
    }
    const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
    if (ipv4) {
        const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
        // Link-local (169.254/16) is excluded: it is the cloud
        // metadata range, never a LAN model server.
        return a === 127 || a === 10
            || (a === 172 && b >= 16 && b <= 31)
            || (a === 192 && b === 168);
    }
    if (host === '::1') return true;
    const firstHextet = Number.parseInt(host.split(':')[0] || '0', 16);
    // fc00::/7 unique-local only; fe80::/10 link-local is excluded
    // for the same reason as 169.254/16 above.
    return (firstHextet & 0xfe00) === 0xfc00;
}
