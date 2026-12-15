// ============================================================
// viewAsPeople.ts — את מי אפשר לבחור ב"התחבר כ…" (ViewAsUser.svelte → /api/view-as).
// שלוש רשימות: מנהלי האתר, חשבונות של דמויות מדורגות, וחיפוש משתמש/ת
// (בלי חיפוש — מי שדירגו לאחרונה). הרשאת הצפייה עצמה נבדקת ב-viewAsAuth.ts בכל בקשה.
// ============================================================

import { findNetworkUsers, queryUsers, type DbUser, type NetworkUser } from './db';
import { OWNER_EMAIL } from './adminUsers';
import { getRoleLabel } from './auth';
import { listAllReviews, listOfficialAccounts } from './rating';
import { mergePerson, viewAsPerson } from './viewAsAuth';

export interface ViewAsPerson {
    id: string;
    name: string;
    /** שורת זיהוי קטנה: תפקיד / עיר / אימייל */
    sub: string;
}

/** מי שברשימה, יחד עם הרשומה שלפיה /api/view-as בודק אם מותר לצפות בשמו */
export type ViewAsEntry = { person: ViewAsPerson; user: DbUser };

const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();
const nameOf = (u: DbUser) => (u.nickname || u.name || (u.email ?? '').split('@')[0] || 'משתמש/ת').trim();
const entry = (u: DbUser, sub = ''): ViewAsEntry => ({ user: u, person: { id: u.id, name: nameOf(u), sub: sub || u.city || u.email || '' } });
const byName = (a: ViewAsEntry, b: ViewAsEntry) => a.person.name.localeCompare(b.person.name, 'he');

/** אנשים לפי מזהים באתר, בסדר הרשימה (בלי כפולים ובלי מי שלא נמצא) */
async function peopleByIds(ids: string[]): Promise<DbUser[]> {
    const unique = [...new Set(ids.filter(Boolean))];
    const found = await Promise.all(unique.map((id) => viewAsPerson(id).catch(() => undefined)));
    return found.filter((u): u is DbUser => !!u && !u.banned);
}

/** מנהלי האתר: סופר-אדמין, אדמין האתר (community-users.role), והבעלים */
export async function listAdmins(): Promise<ViewAsEntry[]> {
    const admins = await queryUsers({
        'filters[role][$in][0]': 'super_admin',
        'filters[role][$in][1]': 'rating_admin',
        'filters[role][$in][2]': 'neighborhood_admin',
        'pagination[limit]': '200',
    });
    const ids = admins.map((u) => u.id);
    if (!admins.some((u) => norm(u.email) === OWNER_EMAIL)) ids.push(`credentials_${OWNER_EMAIL}`);
    return (await peopleByIds(ids))
        .map((u) => entry(u, norm(u.email) === OWNER_EMAIL ? 'בעל האתר' : getRoleLabel(u.role)))
        .sort(byName);
}

/** מי שחשבונם מקושר לדמות מדורגת (תגובה רשמית בדף הדמות) */
export async function listOfficialPeople(): Promise<ViewAsEntry[]> {
    const accounts = await listOfficialAccounts();
    const users = new Map((await peopleByIds(accounts.map((a) => a.userId))).map((u) => [u.id, u]));
    const seen = new Set<string>();
    const out: ViewAsEntry[] = [];
    for (const a of accounts) {
        const u = users.get(a.userId);
        if (!u || seen.has(u.id)) continue;
        seen.add(u.id);
        out.push(entry(u, `🏛️ ${a.officialName}`));
    }
    return out.sort(byName);
}

/**
 * חיפוש משתמש/ת לפי שם משתמש, כינוי, אימייל או טלפון בחשבונות הרשת. בלי חיפוש — מי שדירגו
 * לאחרונה (הדרך המהירה לראות את האתר כמו משתמש/ת פעיל/ה רגיל/ה).
 */
export async function searchPeople(q: string, limit = 20): Promise<ViewAsEntry[]> {
    const counts = new Map<string, number>();
    for (const r of await listAllReviews().catch(() => [])) if (r.user_id) counts.set(r.user_id, (counts.get(r.user_id) ?? 0) + 1);
    const rated = (u: DbUser) => {
        const n = counts.get(u.id);
        return n ? `⭐ ${n} דירוגים${u.city ? ` · ${u.city}` : ''}` : '';
    };

    const term = q.trim();
    if (term.length < 2) {
        return (await peopleByIds([...counts.keys()].slice(0, limit))).map((u) => entry(u, rated(u)));
    }

    const params: Record<string, string> = {
        'filters[$or][0][username][$containsi]': term,
        'filters[$or][1][nickname][$containsi]': term,
        'filters[$or][2][email][$containsi]': term,
        'filters[$or][3][phone][$contains]': term,
        sort: 'id:desc',
        limit: String(limit),
    };
    const digits = term.replace(/\D/g, '');
    if (digits.length >= 4 && digits !== term) params['filters[$or][4][phone][$contains]'] = digits;
    const found = (await findNetworkUsers(params)).filter((nu) => !nu.blocked);

    // המזהה באתר כמו בכניסה: רשומת community-users לפי האימייל, אחרת credentials_<email>
    // (או google_/facebook_ — אם זה המזהה שהדירוגים שלו נכתבו תחתיו)
    const emails = [...new Set(found.map((nu) => norm(nu.email)).filter(Boolean))];
    const records = new Map<string, DbUser>();
    if (emails.length) {
        const p: Record<string, string> = { 'pagination[limit]': '100' };
        emails.forEach((e, i) => (p[`filters[email][$in][${i}]`] = e));
        for (const u of await queryUsers(p).catch(() => [])) records.set(norm(u.email), u);
    }
    const siteId = (nu: NetworkUser): string => {
        const cu = records.get(norm(nu.email));
        if (cu) return cu.id;
        const ids = [norm(nu.email) ? `credentials_${norm(nu.email)}` : '', nu.username].filter(Boolean);
        return ids.find((id) => counts.has(id)) ?? ids[0];
    };
    return found
        .map((nu) => {
            const id = siteId(nu);
            return mergePerson(id, records.get(norm(nu.email)), nu);
        })
        .filter((u): u is DbUser => !!u && !u.banned)
        .map((u) => entry(u, rated(u)));
}
