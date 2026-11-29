/**
 * Core auth route definitions (`/api/auth/*` login, password, join, setup,
 * invite-info, setup-status).
 *
 * Split out of `../auth.ts` (file-size cap): the `createRoute` declarations.
 * The handlers stay in `auth.ts`, which registers them against these routes.
 */

import { createRoute, z } from '@hono/zod-openapi';
import { createApiResponseSchema, SuccessResponseSchema } from '../../lib/validations/shared.schema';
import { LoginSchema, ChangePasswordSchema, JoinTeamSchema, ForgotPasswordSchema, ResetPasswordSchema, AuthResponseSchema, LoginResponseSchema, SetupSchema } from '../../lib/validations/auth.schema';
import { withMcpMetadata } from '../../lib/route-metadata-standards';
import { requireCsrfToken } from '../../lib/middleware/csrf';

export const loginRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/login',
    operationId: 'loginWithPassword',
    summary: 'Log in with email and password',
    description: 'Validates email + password credentials and sets a JWT session cookie. Returns a short-lived 2FA challenge token instead of a session when the account has TOTP enabled.',
    tags: ['auth', 'public'],
    middleware: [requireCsrfToken],
    request: {
        body: {
            content: {
                'application/json': { schema: LoginSchema.describe('Email and password of the account signing in.') }
            }
        }
    },
    responses: {
        200: {
            content: {
                'application/json': { schema: LoginResponseSchema }
            },
            description: 'Login successful'
        },
        400: { description: 'Invalid input' },
        401: { description: 'Unauthorized' }
    }
}, { scopes: [], tier: 'excluded' }));

export const changePasswordRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/change-password',
    operationId: 'changeMyPassword',
    summary: 'Change current user password',
    description: 'Updates the authenticated user\'s password after verifying the current one. Invalidates all outstanding session JWTs for this user on success.',
    tags: ['auth'],
    request: {
        body: {
            content: {
                'application/json': { schema: ChangePasswordSchema.describe('The current password and the new password to replace it with, for the signed-in user.') }
            }
        }
    },
    responses: {
        200: {
            content: {
                'application/json': { schema: SuccessResponseSchema }
            },
            description: 'Password updated'
        },
        401: { description: 'Unauthorized' }
    }
}, { scopes: [], tier: 'excluded' }));

export const joinTeamRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/join',
    operationId: 'joinTeamFromInvite',
    summary: 'Join a team via invitation token',
    description: 'Finalizes a team invitation: validates the invite token, sets the new user\'s password, creates the account, and issues a session cookie.',
    tags: ['auth', 'public'],
    request: {
        body: {
            content: {
                'application/json': { schema: JoinTeamSchema.describe('Invitation token, new password and optional display name used to create an account on the inviting team.') }
            }
        }
    },
    responses: {
        200: {
            content: {
                'application/json': { schema: AuthResponseSchema }
            },
            description: 'Team joined successfully'
        }
    }
}, { scopes: [], tier: 'excluded' }));

export const forgotPasswordRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/forgot-password',
    operationId: 'requestPasswordReset',
    summary: 'Request a password reset email',
    description: 'Triggers a password reset email if the account exists. Always returns 200 even for unknown emails to avoid account enumeration.',
    tags: ['auth', 'public'],
    request: {
        body: {
            content: {
                'application/json': { schema: ForgotPasswordSchema.describe('Email address of the account that should receive a password-reset link.') }
            }
        }
    },
    responses: {
        200: {
            content: {
                'application/json': { schema: SuccessResponseSchema }
            },
            description: 'Reset email sent (if user exists)'
        },
        410: {
            content: {
                'application/json': { schema: z.object({ success: z.literal(false), error: z.object({ code: z.string(), message: z.string() }) }) }
            },
            description: 'Password reset disabled — SaaS tenants must use the workspace portal'
        }
    }
}, { scopes: [], tier: 'excluded' }));

export const resetPasswordRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/reset-password',
    operationId: 'resetPasswordWithToken',
    summary: 'Reset password using a token',
    description: 'Completes a password reset flow: validates the one-time reset token and updates the account password to the new value supplied.',
    tags: ['auth', 'public'],
    request: {
        body: {
            content: {
                'application/json': { schema: ResetPasswordSchema.describe('Reset token from the password-reset email and the new password to set.') }
            }
        }
    },
    responses: {
        200: {
            content: {
                'application/json': { schema: SuccessResponseSchema }
            },
            description: 'Password reset successful'
        }
    }
}, { scopes: [], tier: 'excluded' }));

export const setupRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/setup',
    operationId: 'initializeFirstTenant',
    summary: 'Initialize first tenant and admin',
    description: 'Creates the initial tenant and the first admin user account. Only callable when no tenant-scoped users yet exist (system is uninitialized).',
    tags: ['auth', 'public'],
    request: {
        body: {
            content: {
                'application/json': { schema: SetupSchema.describe('First-run setup details: company name, first admin account and the setup code that authorises creating it.') }
            }
        }
    },
    responses: {
        200: {
            content: {
                'application/json': { schema: AuthResponseSchema }
            },
            description: 'Success'
        },
        403: { description: 'Forbidden: System already initialized' }
    }
}, { scopes: [], tier: 'excluded' }));

// C-10 ③-B — GET /api/auth/invite-info?token= — preview the invited email +
// workspace name on the team-invite accept page (`/join`) before the form.
export const inviteInfoRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/invite-info',
    tags: ['auth', 'public'],
    summary: 'Resolve a team-invite token for the accept page',
    request: { query: z.object({ token: z.string().describe('Team-invite token (the invite id) from the URL.') }) },
    responses: {
        200: { content: { 'application/json': { schema: createApiResponseSchema(z.object({ email: z.string(), workspaceName: z.string() })) } }, description: 'Invite preview' },
        404: { description: 'Invite not found, expired, or already used' },
    },
    operationId: 'getInviteInfo',
    description: 'Public, no-login resolution of a team-invite token into the invited email + workspace name for the /join accept page. Returns 404 for unknown/expired/used invites so the page renders its recovery state.',
}, { scopes: [], tier: 'excluded' }));

// C-10 ③-B — GET /api/auth/setup-status — whether first-run setup is done, so
// the `/setup` page can redirect to /login when the instance already has users.
export const setupStatusRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/setup-status',
    tags: ['auth', 'public'],
    summary: 'Report whether first-run setup is complete',
    responses: {
        200: { content: { 'application/json': { schema: createApiResponseSchema(z.object({ isSetUp: z.boolean() })) } }, description: 'Setup status' },
    },
    operationId: 'getSetupStatus',
    description: 'Public, no-login check of whether the instance has completed first-run setup (any tenant-scoped user exists). Drives the /setup page redirect guard.',
}, { scopes: [], tier: 'excluded' }));
