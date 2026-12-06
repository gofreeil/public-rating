import { redirect, fail } from '@sveltejs/kit';
import { getUserByEmail } from '$lib/server/db';
import { strapiLogin, getStrapiMe, bestStrapiName, friendlyName } from '$lib/server/strapiClient';
import { oauthEnabled } from '../../auth';
import type { PageServerLoad, Actions } from './$types';
import { SHARED_COOKIE, sharedCookieOptions } from '$lib/server/recovery';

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
        const email      = (formData.get('email')    as string)?.trim().toLowerCase();
        const password   = formData.get('password')  as string;

        if (!email || !password) {
            return fail(400, { error: 'יש למלא אימייל וסיסמה' });
        }

        // בדיקה אם המשתמש קיים
        const existingUser = await getUserByEmail(email);
        if (!existingUser) {
            return fail(401, { error: 'אימייל זה לא רשום. האם ברצונך להירשם?' });
        }
        if (existingUser.provider !== 'credentials') {
            return fail(401, { error: `חשבון זה מחובר דרך ${existingUser.provider}. התחבר עם הכפתור המתאים.` });
        }

        // קבלת Strapi JWT ושמירה ב-HTTP-only cookie
        try {
            const { jwt } = await strapiLogin(email, password);
            cookies.set('strapi_jwt', jwt, {
                httpOnly: true,
                secure:   process.env.NODE_ENV === 'production',
                sameSite: 'strict',
                path:     '/',
                maxAge:   60 * 60 * 24 * 365,
            });
            // מזוהה מיד בכל אתרי הרשת (*.gofreeil.com)
            cookies.set(SHARED_COOKIE, jwt, sharedCookieOptions(event.url));
        } catch {
            return fail(401, { error: 'סיסמה שגויה. נסה שוב.' });
        }

        // הצלחה - הקליינט ימשיך עם signIn של Auth.js
        return { success: true };
    },
};
