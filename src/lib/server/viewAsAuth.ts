// ============================================================
// viewAsAuth.ts — מי רשאי/ת "צפה כ…", והסשן של "גולש מחובר" (ראו viewAs.ts).
//
// בכל בקשה בודקים מחדש מול Strapi, לפי הסשן האמיתי (העוגייה לבדה לא נותנת כלום):
// בעל/ת האתר, סופר-אדמין ואדמין האתר (rating_admin). שני המצבים רק מורידים הרשאות,
// ואין צפייה בשם אדם מסוים.
//
// "גולש מחובר" = החשבון המשותף לכל הרשת "גולש לדוגמה" (viewas-member@gofreeil.com) ב-Strapi
// המשותף: חבר/ה רגיל/ה, בלי תפקידים ובלי תוכן, ואף אחד לא נכנס אליו. הסשן נבנה כמו שספק
// gofreeil-sso ב-src/auth.ts בונה אותו כשהחשבון הזה מתחבר (credentials_<email> וכו').
// ה-JWT האישי שלו (לקריאות שהאתר עושה בשם המשתמש, כמו עוגיית strapi_jwt) מונפק בשרת
// ונשאר בזיכרון השרת בלבד: לא בסשן, לא בעוגייה ולא ביומן.
// ============================================================

import type { Session } from '@auth/core/types';
import { findNetworkUsers, getUserByEmail, getUserById, type DbUser } from './db';
import { OWNER_EMAIL } from './adminUsers';
import { bestStrapiName, friendlyName, getStrapiMe, issueSsoJwt } from './strapiClient';
import { avatarSrc } from './userAvatar';

/** החשבון המשותף לכל אתרי הרשת: חבר/ה רגיל/ה, בלי תפקידים ובלי תוכן. אף אחד לא נכנס אליו. */
export const VIEW_AS_MEMBER_EMAIL = 'viewas-member@gofreeil.com';
export const MEMBER_LABEL = 'גולש מחובר';
export const GUEST_LABEL = 'אורח';

const MEMBER_TTL_MS = 10 * 60 * 1000;

const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();

/** רשומת community-users של מי שבסשן: לפי המזהה, ואם לא נמצאה — לפי האימייל */
async function recordOf(user: { id?: string | null; email?: string | null }): Promise<DbUser | undefined> {
    const byId = user.id ? await getUserById(String(user.id)).catch(() => undefined) : undefined;
    if (byId || !user.email) return byId;
    return getUserByEmail(norm(user.email)).catch(() => undefined);
}

/** האם מי שמחובר/ת באמת רשאי/ת לצפות (בדיקה טרייה מול Strapi, לפי הסשן האמיתי) */
export async function mayViewAs(real: Session | null): Promise<boolean> {
    const u = real?.user;
    if (!u?.id) return false;
    if (norm(u.email) === OWNER_EMAIL) return true;
    const role = (await recordOf(u))?.role;
    // neighborhood_admin — ערך ישן של אדמין האתר (ראו lib/server/auth.ts)
    return role === 'super_admin' || role === 'rating_admin' || role === 'neighborhood_admin';
}

/** "גולש לדוגמה": פרטי הסשן כמו בהתחברות שלו, וה-JWT האישי שלו (זיכרון השרת בלבד) */
export interface ViewAsMember {
    user: Session['user'];
    jwt: string;
}

let memberCache: { at: number; member: ViewAsMember } | null = null;
let memberLoading: Promise<ViewAsMember | null> | null = null;

async function loadMember(): Promise<ViewAsMember | null> {
    // לפי האימייל, עם טוקן השרת (לא לפי id קבוע)
    const nu = (await findNetworkUsers({ 'filters[email][$eqi]': VIEW_AS_MEMBER_EMAIL, limit: '1' }).catch(() => []))[0];
    if (!nu || nu.blocked) {
        console.warn(`[view-as] member account ${nu ? 'is blocked' : 'not found'}`);
        return null;
    }
    const minted = await issueSsoJwt(VIEW_AS_MEMBER_EMAIL);
    if (!minted || minted.userId !== nu.id) {
        console.warn(`[view-as] member JWT ${minted ? 'belongs to another account' : 'could not be issued'}`);
        return null;
    }
    // מכאן בדיוק כמו ספק gofreeil-sso + קריאות jwt/session ב-src/auth.ts, עם ה-JWT של החשבון עצמו
    const me = await getStrapiMe(minted.jwt);
    if (!me?.email || Number(me.id) !== nu.id) {
        console.warn('[view-as] member JWT did not resolve to the member account');
        return null;
    }
    const emailLc = norm(me.email);
    const communityUser = await getUserByEmail(emailLc, minted.jwt).catch(() => undefined);
    const id = communityUser?.id ?? `credentials_${emailLc}`;
    const email = communityUser?.email ?? emailLc;
    const record = await getUserById(id, minted.jwt).catch(() => undefined);
    return {
        jwt: minted.jwt,
        user: {
            id,
            email,
            name: friendlyName(communityUser?.name ?? bestStrapiName(me), email),
            image: avatarSrc(me.avatar_url) || undefined,
            provider: 'gofreeil-sso',
            role: record?.role ?? 'user',
            neighborhood: record?.neighborhood ?? '',
            banned: record?.banned ?? false,
        } as Session['user'],
    };
}

/** "גולש לדוגמה" (במטמון כ-10 דקות) — או null אם לא נמצא / נחסם / ה-JWT לא הונפק */
export async function viewAsMember(): Promise<ViewAsMember | null> {
    if (memberCache && Date.now() - memberCache.at < MEMBER_TTL_MS) return memberCache.member;
    memberLoading ??= loadMember()
        .catch(() => null)
        .then((member) => {
            memberCache = member ? { at: Date.now(), member } : null;
            return member;
        })
        .finally(() => {
            memberLoading = null;
        });
    return memberLoading;
}

/** הסשן של "גולש מחובר" — בלי ה-JWT שלו (הסשן מגיע לדפדפן בנתוני ה-layout) */
export function memberSession(member: ViewAsMember, expires: string): Session {
    return { expires, user: { ...member.user } } as Session;
}
