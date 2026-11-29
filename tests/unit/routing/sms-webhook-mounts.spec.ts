import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(__dirname, '..', '..', '..');
const read = (...p: string[]) => readFileSync(join(ROOT, ...p), 'utf8');
const sms = read('server', 'api', 'sms.ts');
// The webhook router moved out of server/api/sms.ts into sms/webhook-routes.ts;
// the mounts moved out of server/index.ts into the routes-*.ts mount groups.
const smsWebhooks = read('server', 'api', 'sms', 'webhook-routes.ts');
const webhooks = read('server', 'routes-webhooks.ts');
const publicMounts = read('server', 'routes-public.ts');

describe('inbound provider webhooks are top-level, including the SMS/email family', () => {
  it('registers the per-company inbound receiver on the webhook router, and no shared one', () => {
    expect(smsWebhooks).toMatch(/smsWebhookRoutes\.post\('\/sms\/inbound\/:tenant'/);
    // There is no shared SMS number any more, so there is no company-less receiver to reach.
    expect(smsWebhooks).not.toMatch(/smsWebhookRoutes\.post\('\/sms\/inbound'/);
  });

  it('registers the three delegated receivers on the webhook router', () => {
    expect(smsWebhooks).toContain('registerSmsStatusRoute(smsWebhookRoutes)');
    expect(smsWebhooks).toContain('registerComplianceStatusRoute(smsWebhookRoutes)');
    expect(smsWebhooks).toContain('registerEmailEventsRoute(smsWebhookRoutes)');
  });

  it('mounts that router at /webhooks, and keeps the opt-in pages public', () => {
    expect(webhooks).toContain(`.route('/webhooks', smsWebhookRoutes)`);
    // Positive control: the browser-facing opt-in pair must STAY on /api/public.
    expect(sms).toMatch(/smsPublicRoutes[\s\S]*\/sms\/optin-resolve/);
    expect(publicMounts).toContain(`.route('/api/public', smsPublicRoutes)`);
  });

  it('leaves no inbound provider webhook under /api/public', () => {
    // Positive control. It reads `smsPublicRoutes` without a trailing dot on
    // purpose: after the split that router is only ever built by chaining off
    // `createApiRouter()`, so `smsPublicRoutes.` appears nowhere and a control
    // written that way would pass by describing a file that no longer exists.
    expect(sms.match(/smsPublicRoutes/g)?.length ?? 0).toBeGreaterThan(0);
    expect(sms).not.toMatch(/smsPublicRoutes\.post\('\/sms\/inbound/);
    expect(sms).not.toContain('registerEmailEventsRoute(smsPublicRoutes)');
  });
});
