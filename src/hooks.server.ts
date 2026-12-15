import { handle as authHandle } from './auth';
import { shareSessionHandle } from '$lib/server/sharedSession';
import { ssoAutoAdopt } from '$lib/server/ssoAdopt';
import { LEGACY_VIEW_COOKIES, VIEW_AS_COOKIE, VIEW_AS_ON_COOKIE, parseViewAs, setViewAs } from '$lib/server/viewAs';
import { GUEST_LABEL, MEMBER_LABEL, mayViewAs, memberSession, viewAsMember } from '$lib/server/viewAsAuth';
import { sequence } from '@sveltejs/kit/hooks';
import { json, type Cookies, type Handle } from '@sveltejs/kit';

/**
 * אחרי auth - אם המשתמש מחובר ויש לו strapiJwt בסשן אך אין cookie,
 * נשמור את ה-JWT ב-HttpOnly cookie (ל-7 ימים).
 * מאפשר לכל שרת-אקשן לקרוא את הטוקן מה-cookie ולשלוח ל-Strapi.
 */
/** בדיקת חסימה - אם המשתמש banned מפנים לדף חסימה */
const checkBanned: Handle = async ({ event, resolve }) => {
    // לא חוסם את דף החסימה עצמו, login, ו-API של auth
    const path = event.url.pathname;
    if (path === '/banned' || path.startsWith('/api/auth') || path === '/login') {
        return resolve(event);
    }
    try {
        const session = await event.locals.auth();
        if (session?.user?.banned) {
            return new Response(null, {
                status: 302,
                headers: { location: '/banned' },
            });
        }
    } catch { /* ignore */ }
    return resolve(event);
};

const setStrApiCookie: Handle = async ({ event, resolve }) => {
    if (!event.cookies.get('strapi_jwt')) {
        try {
            const session = await event.locals.auth();
            const jwt = (session?.user as { strapiJwt?: string } | undefined)?.strapiJwt;
            if (jwt) {
                event.cookies.set('strapi_jwt', jwt, {
                    httpOnly: true,
                    secure:   process.env.NODE_ENV === 'production',
                    sameSite: 'strict',
                    path:     '/',
                    maxAge:   60 * 60 * 24 * 365,
                });
            }
        } catch { /* ignore - session unavailable */ }
    }
    return resolve(event);
};

/**
 * נתיב תמונות המודעות - ציבורי לחלוטין ולא תלוי-משתמש, ולכן עוקף את
 * שרשרת ה-auth: @auth/sveltekit מוסיף Set-Cookie לתשובות, ו-Vercel לעולם
 * לא שומר בקאש הקצה תשובה שנושאת עוגייה. בלי העקיפה ה-CDN היה מחזיר MISS
 * בכל בקשת תמונה והבייטים היו יוצאים מה-origin מחדש בכל פעם (נמדד ואומת
 * באתרי-האח).
 */
const PUBLIC_IMAGE_PATH = /^\/api\/ad-image\/[^/]+\/[^/]+$/;

// נתיבי סריקה של בוטים (וורדפרס/PHP/קבצי סודות) — לאתר הזה אין אף אחד מהם. בלי הקיצור כל
// ניסיון כזה מרנדר את דף ה-404 המלא (כולל ה-layout) ועולה זמן CPU; עונים בשורה אחת, ו-s-maxage
// נותן ל-CDN של Vercel לזכור את התשובה כך שחזרה על אותו נתיב לא מגיעה לפונקציה.
const JUNK_PATH =
    /\.(?:php\d*|aspx?|jsp|cgi)$|^\/(?:wp-[^/]*|wordpress|phpmyadmin|cgi-bin|\.env[^/]*|\.git|\.aws|\.ssh)(?:\/|$)/i;

// עוגיית הסשן של Auth.js (גם בגרסה המאובטחת __Secure-, וגם כשהיא מפוצלת ל-.0/.1)
const SESSION_COOKIE = /(?:^|;\s*)[^=;\s]*session-token[^=;]*=/;

/**
 * מבקר בלי עוגיית סשן הוא אנונימי בהכרח, ו-Auth.js היה מחזיר לו null בכל מקרה — אבל רק אחרי
 * שבנה את כל ההגדרות מחדש (וזה קורה בכל בקשה, גם של בוטים). בלי עוגייה — null מיד.
 * רץ אחרי authHandle, כך שנתיבי /auth/* (התחברות) ממשיכים להיות מטופלים כרגיל.
 */
const skipAuthWhenAnonymous: Handle = async ({ event, resolve }) => {
    if (!SESSION_COOKIE.test(event.request.headers.get('cookie') ?? '')) {
        (event.locals as unknown as Record<string, unknown>).auth = async () => null;
    }
    return resolve(event);
};

/** בקשות שמותרות גם בזמן צפייה: החלפה/חזרה, והתחברות/התנתקות של Auth.js */
const VIEW_AS_OPEN_PATH = /^\/(?:api\/view-as|auth)(?:\/|$)/;
const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** תשובה לבקשת שינוי בזמן צפייה: הסבר ברור, בפורמט שהמסך ששלח אותה יודע להציג */
function readOnlyResponse(request: Request, name: string): Response {
    const message = `👁️ זו צפייה כ${name}, לקריאה בלבד: שום שינוי לא נשמר ושום דבר לא נשלח. כדי לפעול — "חזרה" בפס שבפינת המסך.`;
    // form action של SvelteKit (use:enhance) — failure, כדי שהטופס יציג את ההודעה (המפתח error)
    if (request.headers.get('x-sveltekit-action') === 'true') {
        return json({ type: 'failure', status: 403, data: JSON.stringify([{ error: 1, message: 1 }, message]) });
    }
    const accept = request.headers.get('accept') ?? '';
    if (accept.includes('text/html') && !accept.includes('application/json')) {
        const safe = message.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
        return new Response(`<!doctype html><meta charset="utf-8"><body dir="rtl" style="font-family:sans-serif;padding:2em"><p>${safe}</p><p><a href="javascript:history.back()">← חזרה</a></p>`, {
            status: 403,
            headers: { 'content-type': 'text/html; charset=utf-8' },
        });
    }
    return json({ success: false, ok: false, error: message, message }, { status: 403 });
}

/**
 * "צפה כ…" (viewAs.ts), לפני Auth.js: מוחקים עוגיות של גרסאות קודמות וערך לא מוכר (למשל 'u:<id>'
 * של הצפייה בשם אדם מסוים), ומבטלים את הצפייה בהתנתקות (POST /auth/signout) ואת מצב האורח
 * בכניסה להתחברות (/login, /auth/*). כאן ולא ב-viewAsHandle, כי Auth.js עונה בעצמו על /auth/*.
 */
const viewAsPreAuth: Handle = async ({ event, resolve }) => {
    const { cookies, url, request } = event;
    for (const old of LEGACY_VIEW_COOKIES) if (cookies.get(old) !== undefined) cookies.delete(old, { path: '/' });
    const raw = cookies.get(VIEW_AS_COOKIE);
    const mode = parseViewAs(raw);
    if (!mode) {
        if (raw !== undefined || cookies.get(VIEW_AS_ON_COOKIE) !== undefined) setViewAs(cookies, null);
        return resolve(event);
    }
    const path = url.pathname;
    const signOut = request.method === 'POST' && path === '/auth/signout';
    const signIn = mode === 'guest' && (path === '/login' || path.startsWith('/auth/'));
    if (!signOut && !signIn) return resolve(event);
    setViewAs(cookies, null);
    return withViewAsCleared(await resolve(event), cookies);
};

/**
 * Auth.js עונה בעצמו על /auth/* (בלי ה-resolve של SvelteKit), ואז עוגיות שנקבעו ב-hook לא נכנסות
 * לתשובה — מוסיפים את מחיקת עוגיות הצפייה בעצמנו (בתשובה רגילה הן כבר שם).
 */
function withViewAsCleared(res: Response, cookies: Cookies): Response {
    if (res.headers.getSetCookie().some((c) => c.startsWith(`${VIEW_AS_COOKIE}=`))) return res;
    const out = new Response(res.body, res);
    for (const name of [VIEW_AS_COOKIE, VIEW_AS_ON_COOKIE]) {
        out.headers.append('set-cookie', cookies.serialize(name, '', { path: '/', maxAge: 0, httpOnly: name === VIEW_AS_COOKIE }));
    }
    return out;
}

/**
 * בצפייה כגולש מחובר, מה שהאתר קורא מעוגיית strapi_jwt (קריאות בשם המשתמש) הוא ה-JWT של
 * "גולש לדוגמה" מזיכרון השרת, ולא של המנהל/ת. שום דבר לא נכתב לדפדפן: set/delete עוברים כמו שהם.
 */
function withMemberJwt(cookies: Cookies, jwt: string): Cookies {
    const NAME = 'strapi_jwt';
    return {
        get: (name, opts) => (name === NAME ? jwt : cookies.get(name, opts)),
        getAll: (opts) => [...cookies.getAll(opts).filter((c) => c.name !== NAME), { name: NAME, value: jwt }],
        set: (name, value, opts) => cookies.set(name, value, opts),
        delete: (name, opts) => cookies.delete(name, opts),
        serialize: (name, value, opts) => cookies.serialize(name, value, opts),
    };
}

/**
 * "צפה כ…" (viewAs.ts): מחליפים את הסשן עצמו, ולכן כל דף ו-API רואים גולש מחובר רגיל (החשבון המשותף
 * "גולש לדוגמה") או אורח (בלי סשן) בדיוק כמו שהם — בלי קוד מיוחד בדפים. לקריאה בלבד: בקשות שינוי נעצרות כאן.
 * העוגייה לבדה לא נותנת כלום: ההרשאה נבדקת בכל בקשה מול הסשן האמיתי (viewAsAuth.ts).
 */
const viewAsHandle: Handle = async ({ event, resolve }) => {
    const { cookies } = event;
    const mode = parseViewAs(cookies.get(VIEW_AS_COOKIE));
    if (!mode) return resolve(event);

    const realAuth = event.locals.auth;
    event.locals.realAuth = realAuth;

    let real = null;
    try { real = await realAuth(); } catch { /* סשן לא קריא */ }
    const allowed = !!real && (await mayViewAs(real).catch(() => false));
    const member = allowed && mode === 'member' ? await viewAsMember() : null;
    if (!real || !allowed || (mode === 'member' && !member)) {
        if (allowed) console.warn('[view-as] member account unavailable — view ended');
        setViewAs(cookies, null);
        return resolve(event);
    }
    const name = mode === 'member' ? MEMBER_LABEL : GUEST_LABEL;
    event.locals.viewAs = { mode, name };
    if (!READ_METHODS.has(event.request.method) && !VIEW_AS_OPEN_PATH.test(event.url.pathname)) {
        console.info(`[view-as] read-only: blocked ${event.request.method} ${event.url.pathname}`);
        return readOnlyResponse(event.request, name);
    }
    if (!member) {
        event.locals.auth = async () => null;
        return resolve(event);
    }
    const session = memberSession(member, real.expires);
    event.locals.auth = async () => session;
    event.cookies = withMemberJwt(cookies, member.jwt);
    return resolve(event);
};

/**
 * עוטפים את ה-handle של Auth ב-try/catch.
 * אם ה-JWT קיים בעוגייה אבל לא תקין (למשל AUTH_SECRET שונה),
 * @auth/sveltekit עלול לזרוק - ואז כל הדפים מקבלים 500.
 * הפתרון: אם handle זורק, נמשיך ב-resolve רגיל (משתמש אנונימי).
 */
const appHandle: Handle = async ({ event, resolve }) => {
    if (event.request.method === 'GET' && JUNK_PATH.test(event.url.pathname)) {
        return new Response('Not found', {
            status: 404,
            headers: {
                'content-type': 'text/plain; charset=utf-8',
                'cache-control': 'public, s-maxage=86400',
            },
        });
    }
    if (PUBLIC_IMAGE_PATH.test(event.url.pathname)) {
        (event.locals as unknown as Record<string, unknown>).auth = async () => null;
        return await resolve(event);
    }
    try {
        return await sequence(viewAsPreAuth, ssoAutoAdopt, authHandle, skipAuthWhenAnonymous, viewAsHandle, shareSessionHandle, checkBanned, setStrApiCookie)({ event, resolve });
    } catch (err) {
        console.warn('[hooks] auth handle threw - continuing anonymously:', err);
        return await resolve(event);
    }
};

export const handle: Handle = appHandle;
