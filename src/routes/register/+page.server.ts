import { redirect, fail } from '@sveltejs/kit';
import { getUserByEmail, registerWithCredentials } from '$lib/server/db';
import {
    strapiLogin,
    strapiRegister,
    strapiErrorMessage,
    strapiErrorStatus,
} from '$lib/server/strapiClient';
import { oauthEnabled } from '../../auth';
import type { Actions, PageServerLoad } from './$types';
import { SHARED_COOKIE, sharedCookieOptions } from '$lib/server/recovery';

// גבולות לפי המאגר (עמודות string ב-Strapi = 255) — אותם ערכים ב-maxlength של הטופס
const MAX_USERNAME = 60;
const MAX_EMAIL = 200;
const MAX_PASSWORD = 72; // bcrypt (גם ב-Strapi וגם כאן) מתעלם ממה שאחרי 72

const TEMP_ERROR =
    'תקלה זמנית בשרת — ההרשמה לא הושלמה. מה שהקלדתם נשאר, נסו שוב בעוד רגע.';
const PARTIAL_ERROR =
    'ההרשמה נקטעה באמצע בגלל תקלה זמנית. לחצו שוב על "הרשמה" באותם פרטים — נשלים אותה.';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const PROVIDER_LABELS: Record<string, string> = {
    google: 'Google',
    facebook: 'Facebook',
    'gofreeil-sso': 'יוצאים לחירות',
};

export const load: PageServerLoad = async (event) => {
    const session = await event.locals.auth();
    if (session?.user) throw redirect(302, '/');
    // היעד אחרי הרשמה עם Google/Facebook — כמו בדף ההתחברות
    return {
        oauth: oauthEnabled,
        redirectTo: event.url.searchParams.get('redirect') ?? '/',
        // מדף ההתחברות ("אין חשבון? הירשמו"): האימייל שכבר הוקלד שם לא מוקלד שוב
        prefillEmail: (event.url.searchParams.get('email') ?? '').trim().slice(0, MAX_EMAIL),
    };
};

/** Strapi: שם משתמש מינימום 3 תווים. שם קצר ("דן") לא נחסם — מרפדים אותו רק שם; בקהילה נשמר כמו שהוקלד */
const strapiUsername = (name: string) => (name.length >= 3 ? name : name + '_'.repeat(3 - name.length));

type StrapiResult =
    | { ok: true; jwt: string }
    | { ok: false; kind: 'email_taken' | 'server' | 'rejected'; detail: string };

/**
 * יצירת משתמש ב-Strapi, בלי לתקוע אף אחד:
 *  - תקלת רשת/שרת: ניסיון חוזר אחד (ההרשמה לא אידמפוטנטית — לכן ה"תפוס" שאחריו נבדק כמו בסעיף הבא).
 *  - "תפוס" (400): אותו אימייל + אותה סיסמה = אותו חשבון (שליחה כפולה, או הרשמה שנקטעה אחרי
 *    שהמשתמש כבר נוצר) → נכנסים אליו וממשיכים. אחרת — Strapi מחזיר אותה הודעה גם כששם המשתמש
 *    תפוס וגם כשהאימייל תפוס, ולכן מנסים פעם אחת עם סיומת לשם; אם גם זה נכשל — האימייל תפוס.
 *  - כל 400 אחר (ערך שנדחה) מוחזר עם הסיבה, ולא מתחפש ל"אימייל כבר רשום".
 */
async function createStrapiAccount(username: string, email: string, password: string): Promise<StrapiResult> {
    let name = strapiUsername(username);
    let retriedServer = false;
    let retriedName = false;
    for (let attempt = 0; attempt < 4; attempt++) {
        try {
            return { ok: true, jwt: (await strapiRegister(name, email, password)).jwt };
        } catch (e) {
            const status = strapiErrorStatus(e);
            const why = strapiErrorMessage(e);
            if (status === null || status >= 500) {
                if (retriedServer) return { ok: false, kind: 'server', detail: `${status ?? 'network'} ${why}` };
                retriedServer = true;
                await sleep(1500);
                continue;
            }
            if (/already taken/i.test(why)) {
                try {
                    return { ok: true, jwt: (await strapiLogin(email, password)).jwt };
                } catch (loginErr) {
                    const loginStatus = strapiErrorStatus(loginErr);
                    if (loginStatus === null || loginStatus >= 500) {
                        return { ok: false, kind: 'server', detail: `login ${loginStatus ?? 'network'}` };
                    }
                    // סיסמה אחרת — החשבון של מישהו אחר (או שם המשתמש תפוס)
                }
                if (retriedName) return { ok: false, kind: 'email_taken', detail: why };
                retriedName = true;
                name = `${strapiUsername(username).slice(0, 50)}-${Math.floor(1000 + Math.random() * 9000)}`;
                continue;
            }
            return { ok: false, kind: 'rejected', detail: `${status} ${why}` };
        }
    }
    return { ok: false, kind: 'server', detail: 'attempts exhausted' };
}

/** הודעה בעברית לערך ש-Strapi דחה (400 שאינו "תפוס") */
function rejectedMessage(detail: string): string {
    if (/email/i.test(detail)) return 'כתובת האימייל לא התקבלה — בדקו שהיא נכונה והקלידו אותה שוב.';
    if (/username/i.test(detail)) return 'שם המשתמש לא התקבל — נסו שם אחר (אותיות ומספרים).';
    if (/password/i.test(detail)) return 'הסיסמה לא התקבלה — בחרו סיסמה אחרת.';
    return 'ההרשמה לא התקבלה — בדקו את הפרטים ונסו שוב.';
}

export const actions: Actions = {
    default: async ({ request, cookies, url }) => {
        const formData        = await request.formData();
        const username        = String(formData.get('username') ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_USERNAME);
        const email           = String(formData.get('email') ?? '').trim().toLowerCase();
        const password        = String(formData.get('password') ?? '');
        const confirmPassword = String(formData.get('confirmPassword') ?? '');

        // כל וריאנטי ה-fail באותה צורה { error, code, username, email } — הערכים חוזרים לטופס (גם בלי JS)
        const failWith = (status: number, error: string, code: string) =>
            fail(status, { error, code, username, email });

        if (!username) return failWith(400, 'חסר שם משתמש', 'missing');
        if (!email) return failWith(400, 'חסר אימייל', 'missing');
        if (!password) return failWith(400, 'חסרה סיסמה', 'missing');
        if (email.length > MAX_EMAIL || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            return failWith(400, 'כתובת האימייל לא נראית תקינה — בדקו שהקלדתם אותה נכון.', 'bad_email');
        }
        if (password.length < 6) return failWith(400, 'הסיסמה חייבת להכיל לפחות 6 תווים', 'weak_password');
        if (password.length > MAX_PASSWORD) {
            return failWith(400, `הסיסמה ארוכה מדי (עד ${MAX_PASSWORD} תווים)`, 'weak_password');
        }
        if (password !== confirmPassword) return failWith(400, 'הסיסמאות אינן תואמות', 'mismatch');

        // מה נשלח (אורכים בלבד, בלי תוכן אישי) — לשורת היומן של כל כשל
        const sent = `username=${username.length} email=${email.length} password=${password.length}`;

        // 0. האימייל כבר רשום באתר? בודקים לפני שנוגעים ב-Strapi, כדי לא להשאיר חשבון חצי-יתום
        try {
            const existing = await getUserByEmail(email);
            if (existing) {
                if (existing.provider && existing.provider !== 'credentials') {
                    const via = PROVIDER_LABELS[existing.provider] ?? 'דרך אחרת';
                    return failWith(
                        409,
                        `האימייל הזה כבר רשום דרך ${via}, ולכן אין לו סיסמה. היכנסו בכפתור המתאים.`,
                        'social',
                    );
                }
                return failWith(409, 'האימייל הזה כבר רשום.', 'email_taken');
            }
        } catch (e) {
            console.error('[register] getUserByEmail failed:', e instanceof Error ? e.message : e, '|', sent);
            return failWith(503, TEMP_ERROR, 'server');
        }

        // 1. יצירת משתמש ב-Strapi users-permissions → קבלת JWT
        const strapi = await createStrapiAccount(username, email, password);
        if (!strapi.ok) {
            console.error(`[register] strapi ${strapi.kind}: ${strapi.detail.slice(0, 300)} | ${sent}`);
            if (strapi.kind === 'email_taken') return failWith(409, 'האימייל הזה כבר רשום.', 'email_taken');
            if (strapi.kind === 'server') return failWith(503, TEMP_ERROR, 'server');
            return failWith(400, rejectedMessage(strapi.detail), 'rejected');
        }

        // 2. יצירת רשומת פרופיל ב-community-users. בלעדיה אי אפשר להיכנס לאתר, ולכן כשל כאן
        //    לא מתחפש להצלחה: המשתמש מקבל הודעה, ושליחה חוזרת באותם פרטים משלימה את ההרשמה
        //    (שלב 1 מזהה שהחשבון כבר קיים עם אותה סיסמה וממשיך).
        try {
            await registerWithCredentials(username, email, password);
        } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            if (msg.includes('Email already taken')) {
                // נרשם ברגע האחרון (בקשה כפולה) — החשבון קיים, והסיסמה אומתה מול Strapi בשלב 1
            } else {
                console.error(`[register] community-users write failed: ${msg.slice(0, 300)} | ${sent}`);
                return failWith(503, PARTIAL_ERROR, 'server');
            }
        }

        // 3. שמירת Strapi JWT ב-HTTP-only cookie
        cookies.set('strapi_jwt', strapi.jwt, {
            httpOnly: true,
            secure:   process.env.NODE_ENV === 'production',
            sameSite: 'strict',
            path:     '/',
            maxAge:   60 * 60 * 24 * 365,
        });
        // מזוהה מיד בכל אתרי הרשת (*.gofreeil.com)
        cookies.set(SHARED_COOKIE, strapi.jwt, sharedCookieOptions(url));

        // welcome=new מפעיל את מסך "ברוכים המצטרפים" עם רשת האתרים אחרי ההתחברות
        // הראשונה — נשתל ביעד ה-redirect שעמוד ההתחברות מעביר כ-callbackUrl.
        // האימייל נשלח איתו כדי שלא יוקלד שוב בדף ההתחברות.
        throw redirect(
            302,
            `/login?registered=1&redirect=${encodeURIComponent('/?welcome=new')}&email=${encodeURIComponent(email)}`,
        );
    },
};
