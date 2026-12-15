import type {APIRoute} from 'astro';
import {createSupabaseServerClientFromRequest} from '../../../lib/supabase-server';
import {getOrigin} from '../../../lib/get-origin';
import {isRegistrationEnabled} from '../../../lib/feature-flags';

const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'; // Cloudflare Turnstile token check

/** Returns true only if Cloudflare confirms the sign-up token was solved on this host; fails closed on any error. */
async function verifyTurnstile(token: unknown, request: Request, remoteip: string): Promise<boolean> {
    const secret = process.env.TURNSTILE_SECRET ?? import.meta.env.TURNSTILE_SECRET;
    if (!secret || typeof token !== 'string' || !token || token.length > 2048) return false;
    try {
        const res = await fetch(SITEVERIFY_URL, {
            method: 'POST',
            headers: {'Content-Type': 'application/x-www-form-urlencoded'},
            signal: AbortSignal.timeout(10_000),
            body: new URLSearchParams({secret, response: token, remoteip}),
        });
        if (!res.ok) return false;
        const result = await res.json();
        return result.success === true
            && result.action === 'signup'
            && result.hostname === new URL(request.url).hostname;
    } catch {
        return false;
    }
}

export const POST: APIRoute = async ({request, clientAddress}) => {
    if (!isRegistrationEnabled()) {
        return new Response(JSON.stringify({error: 'Currently for internal use only.'}), {
            status: 403,
            headers: {'Content-Type': 'application/json'},
        });
    }

    const responseHeaders = new Headers({'Content-Type': 'application/json'});
    const supabase = createSupabaseServerClientFromRequest(request, responseHeaders);

    let body: {email?: string; password?: string; display_name?: string; captchaToken?: string};
    try {
        body = await request.json();
    } catch {
        return new Response(JSON.stringify({error: 'Invalid request body.'}), {
            status: 400,
            headers: {'Content-Type': 'application/json'},
        });
    }

    const {email, password, display_name, captchaToken} = body;
    if (!email || !password || !display_name) {
        return new Response(JSON.stringify({error: 'Email, password and display name required.'}), {
            status: 400,
            headers: {'Content-Type': 'application/json'},
        });
    }

    const trimmedName = display_name.trim();
    if (trimmedName.length < 3 || trimmedName.length > 24) {
        return new Response(JSON.stringify({error: 'Display name must be between 3 and 24 characters.'}), {
            status: 400,
            headers: {'Content-Type': 'application/json'},
        });
    }
    if (!/^[\p{L}\p{N} ._-]+$/u.test(trimmedName)) {
        return new Response(JSON.stringify({error: 'Display name may only contain letters, numbers, spaces, dots, underscores and hyphens.'}), {
            status: 400,
            headers: {'Content-Type': 'application/json'},
        });
    }

    if (!await verifyTurnstile(captchaToken, request, clientAddress)) {
        return new Response(JSON.stringify({error: 'Human verification failed. Please try again.'}), {
            status: 403,
            headers: {'Content-Type': 'application/json'},
        });
    }

    const {data, error} = await supabase.auth.signUp({
        email,
        password,
        options: {
            data: {display_name: trimmedName},
            emailRedirectTo: `${getOrigin(request)}/api/auth/callback?flow=signup`,
        },
    });

    if (error) {
        let msg = error.message;
        if (/user already registered/i.test(msg))
            msg = 'This email address is already registered. Please log in instead.';
        else if (/email.*rate.limit|too many/i.test(msg))
            msg = 'Too many attempts. Please wait a moment and try again.';
        else if (/invalid email/i.test(msg))
            msg = 'Please enter a valid email address.';
        else if (/password.*short|at least/i.test(msg))
            msg = 'Password must be at least 6 characters.';
        return new Response(JSON.stringify({error: msg}), {
            status: 400,
            headers: {'Content-Type': 'application/json'},
        });
    }

    const needsConfirmation = !data.session;

    responseHeaders.set('Content-Type', 'application/json');
    return new Response(JSON.stringify({ok: true, needsConfirmation, display_name: trimmedName}), {
        status: 200,
        headers: responseHeaders,
    });
};

