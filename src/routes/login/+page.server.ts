import { redirect, fail } from '@sveltejs/kit';
import { getUserByEmail, setCredentialsPassword, verifyCredentials } from '$lib/server/db';
import {
    strapiLogin,
    strapiErrorMessage,
    strapiErrorStatus,
    getStrapiMe,
    bestStrapiName,
    friendlyName,
} from '$lib/server/strapiClient';
import { oauthEnabled } from '../../auth';
import type { PageServerLoad, Actions } from './$types';
import { SHARED_COOKIE, sharedCookieOptions } from '$lib/server/recovery';

const TEMP_ERROR = 'תקלה זמנית בשרת — לא הצלחנו לבדוק את הפרטים. מה שהקלדתם נשאר, נסו שוב בעוד רגע.';

/** שמות ספקי הכניסה להצגה בהודעה (מה שנשמר ב-community-users.provider) */
const PROVIDER_LABELS: Record<string, string> = {
    google: 'Google',
    facebook: 'Facebook',
    'gofreeil-sso': 'יוצאים לחירות',
};

// מספר הוואטסאפ של אדמין הרשת (כפתור "נתקלת בבעיה?"): מקור אחד באתר הקהילה, עם גיבוי קבוע
let supportWaCache: { at: number; wa: string } | null = null;
async function fetchSupportWa(): Promise<string> {
	if (supportWaCache && Date.now() - supportWaCache.at < 5 * 60_000) return supportWaCache.wa;
	let wa = '972508750632';
	try {
		const r = await fetch('https://community.gofreeil.com/api/support-wa', { signal: AbortSignal.timeout(1500) });
		const j = (await r.json()) as { wa?: string };
		if (j?.wa && /^\d{11,13}$/.test(j.wa)) wa = j.wa;
	} catch { /* נשאר הגיבוי */ }
	supportWaCache = { at: Date.now(), wa };
	return wa;
}

export const load: PageServerLoad = async (event) => {
    const session = await event.locals.auth();

    if (session?.user) {
        const redirectTo = event.url.searchParams.get('redirect') ?? '/';
        throw redirect(302, redirectTo);
    }

    // זיהוי מראש דרך העוגייה המשותפת gofreeil-auth (.gofreeil.com): מי שכבר מחובר
    // באתר אחר של יוצאים לחירות רואה "המשך כ-<שם>" בלחיצה אחת. עוגייה מתה או
    // חסרה → null, וכפתור ה-SSO מוצג כאפשרות משנית בלבד (לא כהבטחה שתיכשל).
    let ssoName: string | null = null;
    const sharedJwt = event.cookies.get('gofreeil-auth');
    if (sharedJwt) {
        try {
            const me = await getStrapiMe(sharedJwt);
            if (me?.email) ssoName = friendlyName(bestStrapiName(me), me.email) || 'חבר הקהילה';
        } catch { /* Strapi לא זמין - מציגים את הדף הרגיל */ }
    }

    return { supportWa: await fetchSupportWa(),
        oauth: oauthEnabled,
        ssoName,
        redirectTo:  event.url.searchParams.get('redirect') ?? '/',
        error:       event.url.searchParams.get('error') ?? null,
        registered:  event.url.searchParams.get('registered') === '1',
        // מדף ההרשמה (אחרי הרשמה, או "האימייל כבר רשום"): האימייל לא מוקלד שוב
        prefillEmail: (event.url.searchParams.get('email') ?? '').trim().slice(0, 200),
    };
};

export const actions: Actions = {
    /**
     * שלב 1: בדיקת אימייל+סיסמה בשרת (validation + Strapi JWT cookie).
     * אם הכל תקין, מחזיר { success: true } -
     * ואז הקליינט קורא ל-signIn('credentials') של Auth.js.
     */
    credentials: async (event) => {
        const { cookies } = event;
        const formData   = await event.request.formData();
        const email      = String(formData.get('email') ?? '').trim().toLowerCase();
        const password   = String(formData.get('password') ?? '');

        // כל וריאנטי ה-fail באותה צורה { error, code } — ה-code קובע איזו פעולה מוצגת ליד ההודעה
        if (!email) return fail(400, { error: 'חסר אימייל', code: 'missing' });
        if (!password) return fail(400, { error: 'חסרה סיסמה', code: 'missing' });

        // בדיקה אם המשתמש קיים. תקלת שרת היא לא "אימייל לא רשום" — אומרים את האמת
        let existingUser;
        try {
            existingUser = await getUserByEmail(email);
        } catch (e) {
            console.error('[login] getUserByEmail failed:', e instanceof Error ? e.message : e);
            return fail(503, { error: TEMP_ERROR, code: 'server' });
        }
        if (!existingUser) {
            return fail(401, { error: 'האימייל הזה עוד לא רשום באתר.', code: 'no_account' });
        }
        if (existingUser.provider !== 'credentials') {
            const via = PROVIDER_LABELS[existingUser.provider ?? ''] ?? 'דרך אחרת';
            return fail(401, {
                error: `החשבון הזה נרשם דרך ${via}, ולכן אין לו סיסמה. היכנסו בכפתור המתאים.`,
                code: 'social',
            });
        }

        // הסיסמה נבדקת מול ה-Strapi המשותף (מקור האמת, כולל "שכחתי סיסמה"), ומשם נקבעות העוגיות
        let jwt: string | null = null;
        try {
            jwt = (await strapiLogin(email, password)).jwt;
        } catch (e) {
            const status = strapiErrorStatus(e);
            // Strapi עונה 400 על סיסמה שגויה (וגם על חשבון חסום / לא מאושר). כל דבר אחר הוא תקלה, לא "סיסמה שגויה"
            if (status === null || status >= 500) {
                console.error('[login] strapi login failed:', e instanceof Error ? e.message : e);
                return fail(503, { error: TEMP_ERROR, code: 'server' });
            }
            const why = strapiErrorMessage(e);
            if (/blocked/i.test(why)) {
                return fail(403, { error: 'החשבון הזה נחסם. לבירור כתבו לאדמין בוואטסאפ.', code: 'blocked' });
            }
        }

        try {
            if (jwt) {
                // Strapi אישר את הסיסמה. אחרי "שכחתי סיסמה" ההאש המקומי עוד ישן, ו-authorize
                // היה דוחה את הסיסמה הנכונה — מסנכרנים אותו לפני שממשיכים.
                if (!(await verifyCredentials(email, password))) {
                    await setCredentialsPassword(email, password);
                }
            } else if (!(await verifyCredentials(email, password))) {
                return fail(401, { error: 'הסיסמה לא נכונה.', code: 'bad_password' });
            }
            // (חשבון ותיק שקיים רק בקהילה, בלי חשבון Strapi: ה-signIn callback יקים לו אחד)
        } catch (e) {
            console.error('[login] password check failed:', e instanceof Error ? e.message : e);
            return fail(503, { error: TEMP_ERROR, code: 'server' });
        }

        if (jwt) {
            cookies.set('strapi_jwt', jwt, {
                httpOnly: true,
                secure:   process.env.NODE_ENV === 'production',
                sameSite: 'strict',
                path:     '/',
                maxAge:   60 * 60 * 24 * 365,
            });
            // מזוהה מיד בכל אתרי הרשת (*.gofreeil.com)
            cookies.set(SHARED_COOKIE, jwt, sharedCookieOptions(event.url));
        }

        // הצלחה - הקליינט ימשיך עם signIn של Auth.js
        return { success: true };
    },
};
