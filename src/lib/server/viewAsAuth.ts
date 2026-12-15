// ============================================================
// viewAsAuth.ts — מי רשאי/ת "להתחבר כ…" ואת מי, והסשן שנבנה בשם האדם הנבחר (ראו viewAs.ts).
//
// בכל בקשה בודקים מחדש מול Strapi, לפי הסשן האמיתי (העוגייה לבדה לא נותנת כלום):
//   סופר-אדמין (או בעל האתר) — כל אדם חוץ מעצמו/ה;
//   אדמין האתר (rating_admin) — כל אדם שאינו סופר-אדמין ואינו בעל האתר.
//
// המזהה של אדם באתר הוא מה ש-src/auth.ts שם ב-session.user.id (וזה ה-user_id על הדירוגים):
// external_id של רשומת community-users, ובלעדיה credentials_<email> (כניסת SSO) או
// google_<id> / facebook_<id>. הפרטים: רשומת community-users (תפקיד, חסימה) + החשבון ברשת
// (שם, אימייל, תמונה — מה שההתחברות עצמה רואה).
// ============================================================

import type { Session } from '@auth/core/types';
import { findNetworkUsers, getUserByEmail, getUserById, type DbUser, type NetworkUser } from './db';
import { OWNER_EMAIL } from './adminUsers';
import { bestStrapiName, friendlyName } from './strapiClient';
import { avatarSrc } from './userAvatar';

export type ViewAsRole = 'super_admin' | 'rating_admin';

const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();
const isOwner = (email: string | null | undefined) => norm(email) === OWNER_EMAIL;
const OAUTH_ID = /^(?:google|facebook)_/;

/** רשומת community-users של מי שבסשן: לפי המזהה, ואם לא נמצאה — לפי האימייל */
async function recordOf(user: { id?: string | null; email?: string | null }): Promise<DbUser | undefined> {
    const byId = user.id ? await getUserById(String(user.id)).catch(() => undefined) : undefined;
    if (byId || !user.email) return byId;
    return getUserByEmail(norm(user.email)).catch(() => undefined);
}

/** התפקיד האמיתי של מי שמחובר/ת, אם הוא מתיר "התחבר כ…" (בדיקה טרייה מול Strapi) */
export async function viewAsRoleOf(real: Session | null): Promise<ViewAsRole | null> {
    const u = real?.user;
    if (!u?.id) return null;
    if (isOwner(u.email)) return 'super_admin';
    const role = (await recordOf(u))?.role;
    if (role === 'super_admin') return 'super_admin';
    // neighborhood_admin — ערך ישן של אדמין האתר (ראו auth.ts)
    return role === 'rating_admin' || role === 'neighborhood_admin' ? 'rating_admin' : null;
}

/** האם המחובר/ת (בתפקיד role) רשאי/ת לצפות בשם target */
export function mayViewAs(role: ViewAsRole, real: Session, target: DbUser): boolean {
    if (target.id === String(real.user.id)) return false;
    const email = norm(real.user.email);
    if (email && norm(target.email) === email) return false;
    if (role === 'super_admin') return true;
    return target.role !== 'super_admin' && !isOwner(target.email);
}

/** החשבון ברשת שמאחורי מזהה באתר */
async function networkUserFor(id: string): Promise<NetworkUser | undefined> {
    let filter: Record<string, string>;
    if (id.startsWith('credentials_')) filter = { 'filters[email][$eqi]': id.slice('credentials_'.length) };
    else if (OAUTH_ID.test(id)) filter = { 'filters[username][$eq]': id };
    else if (/^\d+$/.test(id)) filter = { 'filters[id][$eq]': id };
    else filter = { 'filters[external_id][$eq]': id };
    return (await findNetworkUsers({ ...filter, limit: '1' }))[0];
}

const EMPTY_USER: Omit<DbUser, 'id'> = {
    name: null, email: null, phone: '', neighborhood: '', city: '', avatar_url: null, provider: null,
    nickname: '', business: '', notifications: 0, family_status: '', gender: '', birth_date: '', balance: 0,
    role: 'user', banned: false, created_at: '',
};

/** האדם במזהה id, כפי שהאתר רואה אותו (community-users + החשבון ברשת). undefined = אין כזה */
export function mergePerson(id: string, cu: DbUser | undefined, nu: NetworkUser | undefined): DbUser | undefined {
    if (!cu && !nu) return undefined;
    return {
        ...EMPTY_USER,
        ...cu,
        id,
        name: cu?.name || (nu ? bestStrapiName({ username: nu.username }) : '') || null,
        email: cu?.email || nu?.email || null,
        phone: cu?.phone || nu?.phone || '',
        city: cu?.city || nu?.city || '',
        nickname: cu?.nickname || nu?.nickname || '',
        // התמונה בסשן האמיתי מגיעה מהחשבון ברשת (userAvatar.syncAvatar)
        avatar_url: nu?.avatar_url || cu?.avatar_url || null,
        provider: cu?.provider ?? (OAUTH_ID.test(id) ? id.split('_')[0] : 'gofreeil-sso'),
    };
}

export async function viewAsPerson(id: string): Promise<DbUser | undefined> {
    const key = String(id ?? '').trim();
    if (!key) return undefined;
    const [cu, nu] = await Promise.all([
        getUserById(key).catch(() => undefined),
        networkUserFor(key).catch(() => undefined),
    ]);
    return mergePerson(key, cu, nu);
}

/** האדם שבשמו צופים בבקשה הזאת, אחרי אימות — או null (ואז העוגייה נמחקת) */
export async function resolveViewAsTarget(real: Session | null, id: string): Promise<DbUser | null> {
    const role = await viewAsRoleOf(real);
    if (!role || !real) return null;
    const target = await viewAsPerson(id);
    return target && mayViewAs(role, real, target) ? target : null;
}

/** הסשן כפי ש-src/auth.ts היה בונה אותו אילו האדם עצמו התחבר (בלי ה-JWT האישי שלו ל-Strapi) */
export function sessionFor(target: DbUser, expires: string): Session {
    return {
        expires,
        user: {
            id: target.id,
            email: target.email ?? '',
            name: friendlyName(target.name, target.email),
            image: avatarSrc(target.avatar_url) || null,
            provider: target.provider ?? undefined,
            role: target.role || 'user',
            neighborhood: target.neighborhood ?? '',
            banned: !!target.banned,
        },
    } as Session;
}

/** שם להצגה בפס הצפייה ובהודעת "לקריאה בלבד" */
export const displayName = (u: DbUser): string => friendlyName(u.nickname || u.name, u.email) || 'משתמש/ת';
