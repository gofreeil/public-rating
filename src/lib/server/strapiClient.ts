// ============================================================
// Strapi 5 HTTP Client
// כל הבקשות לבאקאנד עוברות דרך כאן
// ============================================================

import { isViewing } from './viewAs';

const STRAPI_URL   = process.env.STRAPI_URL   ?? 'http://localhost:1337';

function getHeaders(jwt?: string): HeadersInit {
    // בלי JWT של משתמש — נופלים ל-STRAPI_TOKEN (כמו באתר הקהילה); בפרודקשן
    // כתיבה אנונימית ל-items חסומה (403), אז בלעדיו דירוגים לא נשמרים
    const auth = jwt ?? process.env.STRAPI_TOKEN;
    return {
        'Content-Type': 'application/json',
        ...(auth ? { Authorization: `Bearer ${auth}` } : {}),
    };
}

export async function strapiGet<T = unknown>(
    path: string,
    params?: Record<string, string>,
    jwt?: string
): Promise<T> {
    const url = new URL(STRAPI_URL + path);
    if (params) {
        Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
    }
    const res = await fetch(url.toString(), { headers: getHeaders(jwt) });
    if (!res.ok) {
        const text = await res.text();
        throw new Error(`[Strapi] GET ${path} → ${res.status}: ${text}`);
    }
    return res.json() as Promise<T>;
}

// ============================================================
// כתיבות (POST/PUT): ניסיון חוזר אחד ויומן שמראה מה נשלח
// (טפסים סלחניים — ~/.claude/patterns/forgiving-forms.md)
//
// כשל כתיבה בלי פרטים הוא "500" שאי אפשר לשחזר: ערך ארוך מדי לעמודת string
// (255) ב-Strapi מחזיר 500 גנרי, והמשתמש רואה "שגיאה" בלי שמישהו יודע למה.
//   • תקלת שרת (5xx) או רשת: ניסיון נוסף אחד אחרי 1.5 שניות, עם warn.
//     4xx לא חוזרים — הבקשה עצמה פסולה, ניסיון נוסף לא ישנה.
//   • כל כשל סופי נרשם עם סיכום מה נשלח (אורכי שדות ומפתחות JSON), בלי תוכן.
//   • הניסיון החוזר רלוונטי גם ל-POST: במקרה הנדיר שהכתיבה הראשונה כן נקלטה
//     וה-5xx הגיע אחריה, ייווצר פריט כפול. עדיף על משתמש שמאבד מה שכתב.
// ============================================================

const RETRY_DELAY_MS = 1500;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * סיכום מה נשלח, בלי תוכן אישי: אורך כל מחרוזת, ולאובייקטים — מפתחות וגודל.
 * category / status1 הם קבועים של המערכת ולכן מוצגים כמו שהם (שגיאת enum נראית מיד).
 */
export function summarizeBody(body: unknown): Record<string, unknown> {
    const root = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
    const data = root.data && typeof root.data === 'object' ? (root.data as Record<string, unknown>) : root;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(data)) {
        if (typeof v === 'string') out[k] = k === 'category' || k === 'status1' ? v : v.length;
        else if (Array.isArray(v)) out[k] = `[${v.length}]`;
        else if (v && typeof v === 'object') {
            out[k] = `{${Object.keys(v).slice(0, 20).join(',')}} ${JSON.stringify(v).length}B`;
        } else out[k] = v === null ? null : typeof v;
    }
    return out;
}

/** קוד ה-HTTP מתוך שגיאה של הלקוח הזה ("[Strapi] POST /x → 400: ..."); null = תקלת רשת */
export function strapiErrorStatus(e: unknown): number | null {
    const m = /→ (\d{3})/.exec(errText(e));
    return m ? Number(m[1]) : null;
}

/** ההודעה ש-Strapi כתב בגוף השגיאה ({"error":{"message":...}}), או ריק */
export function strapiErrorMessage(e: unknown): string {
    const text = errText(e);
    const i = text.indexOf('{');
    if (i < 0) return '';
    try {
        const j = JSON.parse(text.slice(i));
        return String(j?.error?.message ?? j?.message ?? '');
    } catch {
        return '';
    }
}

/** "צפה כ…" (viewAs.ts) — צפייה כגולש מחובר או כאורח לקריאה בלבד: שום כתיבה לא יוצאת */
export class ViewAsReadOnlyError extends Error {
    constructor(method: string, path: string) {
        super(`[view-as] read-only: ${method} ${path} not sent`);
    }
}

function blockWhileViewing(method: string, path: string): void {
    if (!isViewing()) return;
    console.info(`[view-as] read-only: skipped ${method} ${path}`);
    throw new ViewAsReadOnlyError(method, path);
}

async function sendWrite(method: 'POST' | 'PUT', path: string, body: unknown, jwt?: string): Promise<Response> {
    blockWhileViewing(method, path);
    const attempt = () =>
        fetch(STRAPI_URL + path, { method, headers: getHeaders(jwt), body: JSON.stringify(body) });

    let res: Response | null = null;
    try {
        res = await attempt();
    } catch (e) {
        console.warn(`[strapi] ${method} ${path} לא הגיע לשרת (${errText(e)}) — ניסיון חוזר אחד`);
    }
    if (!res || res.status >= 500) {
        if (res) console.warn(`[strapi] ${method} ${path} → ${res.status} — ניסיון חוזר אחד`);
        await sleep(RETRY_DELAY_MS);
        try {
            res = await attempt();
        } catch (e) {
            console.error(
                `[strapi] ${method} ${path} נכשל גם בניסיון החוזר (רשת): ${errText(e)} | נשלח: ${JSON.stringify(summarizeBody(body))}`,
            );
            throw e;
        }
    }
    return res;
}

async function writeJson<T>(method: 'POST' | 'PUT', path: string, body: unknown, jwt?: string): Promise<T> {
    const res = await sendWrite(method, path, body, jwt);
    if (!res.ok) {
        const text = await res.text();
        console.error(
            `[strapi] ${method} ${path} → ${res.status}: ${text.slice(0, 300)} | נשלח: ${JSON.stringify(summarizeBody(body))}`,
        );
        throw new Error(`[Strapi] ${method} ${path} → ${res.status}: ${text}`);
    }
    return res.json() as Promise<T>;
}

export async function strapiPost<T = unknown>(path: string, body: unknown, jwt?: string): Promise<T> {
    return writeJson<T>('POST', path, body, jwt);
}

export async function strapiPut<T = unknown>(path: string, body: unknown, jwt?: string): Promise<T> {
    return writeJson<T>('PUT', path, body, jwt);
}

/** מחיקה לצמיתות — רק למסלולים מפורשים (מחיקה מהאשפה בפאנל הניהול);
 *  כל השאר באתר עובד בהסרה רכה (status1=deleted) */
export async function strapiDelete(path: string, jwt?: string): Promise<void> {
    blockWhileViewing('DELETE', path);
    const res = await fetch(STRAPI_URL + path, {
        method:  'DELETE',
        headers: getHeaders(jwt),
    });
    if (!res.ok) {
        const text = await res.text();
        throw new Error(`[Strapi] DELETE ${path} → ${res.status}: ${text}`);
    }
}

// ============================================================
// ---- Auth (users-permissions plugin - ללא token) ----
// ============================================================

export interface StrapiUser {
    id: number;
    username: string;
    email: string;
    // שדות שם אפשריים — רק אם ה-Strapi המשותף שומר שם אמיתי (לא מובטחים)
    name?: string;
    displayName?: string;
    firstname?: string;
    lastname?: string;
    /** תמונת הפרופיל: קישור (Google/Facebook) או data:image שהועלה ידנית בקהילה */
    avatar_url?: string | null;
}

/**
 * האם המחרוזת היא מזהה־מכונה של ספק OAuth (google_1164…, facebook_123…) ולא שם אמיתי.
 * ה-Strapi המשותף יוצר למשתמשי OAuth username בצורת "<provider>_<id>" — אסור להציג אותו.
 */
export function isMachineUsername(name: string): boolean {
    return /^[a-z][a-z0-9]*[_-]\d{5,}$/i.test(name.trim());
}

/** בוחר את השם האמיתי הטוב ביותר שקיים על רשומת ה-Strapi (username כברירת מחדל) */
export function bestStrapiName(u: Partial<StrapiUser>): string {
    const full = [u.firstname, u.lastname].filter(Boolean).join(' ').trim();
    return (u.name || u.displayName || full || u.username || '').trim();
}

/**
 * שם תצוגה ידידותי: שם אמיתי אם קיים; אחרת נגזר מהאימייל (החלק שלפני ה-@).
 * לעולם לא מחזיר מזהה־מכונה כמו google_1164… .
 */
export function friendlyName(rawName: string | null | undefined, email: string | null | undefined): string {
    const name = (rawName ?? '').trim();
    if (name && !name.includes('@') && !isMachineUsername(name)) return name;
    const local = (email ?? '').split('@')[0] ?? '';
    if (!local) return '';
    return local
        .split(/[._-]+/)
        .filter(Boolean)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(' ');
}

export interface StrapiAuthResponse {
    jwt: string;
    user: StrapiUser;
}

/** לוגין עם אימייל + סיסמה */
export async function strapiLogin(identifier: string, password: string): Promise<StrapiAuthResponse> {
    const attempt = () =>
        fetch(STRAPI_URL + '/api/auth/local', {
            method:  'POST',
            headers: { 'Content-Type': 'application/json' },
            body:    JSON.stringify({ identifier, password }),
        });
    // התחברות לא משנה כלום בשרת, ולכן בטוח לנסות שוב פעם אחת בתקלת רשת/שרת רגעית
    let res: Response | null = null;
    try {
        res = await attempt();
    } catch { /* רשת — ניסיון חוזר אחד */ }
    if (!res || res.status >= 500) {
        await sleep(RETRY_DELAY_MS);
        res = await attempt();
    }
    if (!res.ok) {
        const text = await res.text();
        throw new Error(`[Strapi] LOGIN → ${res.status}: ${text}`);
    }
    return res.json() as Promise<StrapiAuthResponse>;
}

/**
 * אימות JWT מול ה-Strapi המשותף והחזרת המשתמש (GET /api/users/me).
 * משמש את כניסת ה-SSO ("יוצאים לחירות"): העוגייה המשותפת gofreeil-auth מכילה
 * JWT שנשתל ע"י אתר אחר תחת gofreeil.com — מאמתים אותו וקובעים מי המשתמש.
 * מחזיר null אם ה-JWT חסר/פג/לא תקין.
 */
export async function getStrapiMe(jwt: string): Promise<StrapiUser | null> {
    if (!jwt) return null;
    try {
        const res = await fetch(STRAPI_URL + '/api/users/me', {
            headers: { Authorization: `Bearer ${jwt}` },
        });
        if (!res.ok) return null;
        return (await res.json()) as StrapiUser;
    } catch {
        return null;
    }
}

/**
 * JWT של חשבון ברשת לפי אימייל (POST /api/sso/issue-jwt עם טוקן השרת) — רק ל-"צפה כ…" (viewAsAuth.ts),
 * לחשבון המשותף "גולש לדוגמה". הטוקן נשאר בזיכרון השרת בלבד. null = נכשל.
 */
export async function issueSsoJwt(email: string): Promise<{ jwt: string; userId: number } | null> {
    try {
        const res = await fetch(STRAPI_URL + '/api/sso/issue-jwt', {
            method:  'POST',
            headers: getHeaders(),
            body:    JSON.stringify({ email }),
        });
        if (!res.ok) {
            console.warn(`[strapi] issue-jwt → ${res.status}`);
            return null;
        }
        const out = (await res.json()) as { jwt?: unknown; userId?: unknown };
        return typeof out.jwt === 'string' && out.jwt && out.userId != null
            ? { jwt: out.jwt, userId: Number(out.userId) }
            : null;
    } catch (e) {
        console.warn(`[strapi] issue-jwt לא הגיע לשרת (${errText(e)})`);
        return null;
    }
}

/** הרשמה עם שם משתמש, אימייל + סיסמה */
export async function strapiRegister(username: string, email: string, password: string): Promise<StrapiAuthResponse> {
    const res = await fetch(STRAPI_URL + '/api/auth/local/register', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ username, email, password }),
    });
    if (!res.ok) {
        const text = await res.text();
        throw new Error(`[Strapi] REGISTER → ${res.status}: ${text}`);
    }
    return res.json() as Promise<StrapiAuthResponse>;
}
