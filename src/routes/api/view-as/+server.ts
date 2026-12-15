import { json } from '@sveltejs/kit';
import { setViewAs } from '$lib/server/viewAs';
import { displayName, mayViewAs, viewAsPerson, viewAsRoleOf } from '$lib/server/viewAsAuth';
import { listAdmins, listOfficialPeople, searchPeople, type ViewAsEntry } from '$lib/server/viewAsPeople';
import type { RequestHandler } from './$types';

// "התחבר כ…" (ViewAsUser.svelte) — ראו viewAs.ts. החוזה: ~/.claude/patterns/view-as.md
// כאן תמיד לפי הסשן האמיתי (locals.realAuth), גם כשכבר צופים בשם מישהו אחר.

const realSession = async (locals: App.Locals) => {
    try {
        return await (locals.realAuth ?? locals.auth)();
    } catch {
        return null;
    }
};

const LISTS = [
    { key: 'admins', icon: '🛡️', label: 'התחבר כמנהל/ת' },
    {
        key: 'officials',
        icon: '🏛️',
        label: 'התחבר כדמות מדורגת',
        tip: 'חשבון שמקושר לדף של נבחר/ת ציבור או בעל/ת תפקיד — רואים את התגובה הרשמית ואת הפניות כמו שהם/ן רואים',
    },
    { key: 'users', icon: '👤', label: 'התחבר כמשתמש/ת', search: true },
];

/**
 * בלי list — המצב: מה מותר לפי הסשן האמיתי, ובשם מי צופים עכשיו.
 * ?list=admins | officials | users (&q=) — את מי אפשר לבחור. למנהלים בלבד.
 */
export const GET: RequestHandler = async ({ locals, url, setHeaders }) => {
    setHeaders({ 'cache-control': 'private, no-store' });
    const real = await realSession(locals);
    const role = await viewAsRoleOf(real);
    if (!url.searchParams.has('list')) {
        return json({
            success: true,
            admin: !!role,
            superAdmin: role === 'super_admin',
            guestOk: !!role,
            viewAs: locals.viewAs ? { guest: locals.viewAs.guest, name: locals.viewAs.name } : null,
            lists: role ? LISTS : [],
        });
    }
    if (!real || !role) {
        return json({ success: false, people: [], message: 'הצפייה בשם אחרים פתוחה למנהלי האתר בלבד' }, { status: 403 });
    }
    const list = url.searchParams.get('list');
    const q = (url.searchParams.get('q') ?? '').slice(0, 80);
    let entries: ViewAsEntry[] = [];
    try {
        entries = list === 'admins' ? await listAdmins() : list === 'officials' ? await listOfficialPeople() : await searchPeople(q);
    } catch (e) {
        console.warn('[view-as] list failed:', list, e instanceof Error ? e.message : e);
        return json({ success: false, people: [], message: 'הרשימה לא נטענה — נסו שוב בעוד רגע' }, { status: 503 });
    }
    // רק מי שמותר לצפות בשמו (לא את עצמי; אדמין האתר — לא סופר-אדמין ולא הבעלים)
    const people = entries.filter((e) => mayViewAs(role, real, e.user)).map((e) => e.person);
    return json({ success: true, people });
};

/**
 * { mode: 'real' } — חזרה לחשבון שלי · { mode: 'guest' } — אורח (רק מוריד הרשאות)
 * { mode: 'as', userId } — צפייה בשם אדם, למנהלים בלבד (נבדק שוב בכל בקשה ב-hooks.server.ts)
 */
export const POST: RequestHandler = async ({ locals, request, cookies, url }) => {
    let body: { mode?: unknown; userId?: unknown } = {};
    try { body = await request.json(); } catch { /* גוף ריק */ }
    const mode = String(body?.mode ?? '');
    const secure = url.protocol === 'https:';

    if (mode === 'real') {
        setViewAs(cookies, null);
        return json({ success: true });
    }
    if (mode === 'guest') {
        setViewAs(cookies, { guest: true }, secure);
        return json({ success: true });
    }
    if (mode === 'as') {
        const real = await realSession(locals);
        if (!real?.user) return json({ success: false, message: 'צריך להתחבר כדי לצפות בשם מישהו אחר' }, { status: 401 });
        const role = await viewAsRoleOf(real);
        if (!role) return json({ success: false, message: 'הצפייה בשם אחרים פתוחה למנהלי האתר בלבד' }, { status: 403 });
        const id = String(body?.userId ?? '').trim();
        const u = id ? await viewAsPerson(id).catch(() => undefined) : undefined;
        if (!u) return json({ success: false, message: 'המשתמש/ת לא נמצא/ה — אולי החשבון נמחק. רעננו את הרשימה' }, { status: 404 });
        if (!mayViewAs(role, real, u)) {
            return json({ success: false, message: 'אי אפשר לצפות בשם עצמך, ואדמין האתר לא יכול/ה לצפות בשם סופר-אדמין' }, { status: 403 });
        }
        setViewAs(cookies, { guest: false, id: u.id }, secure);
        return json({ success: true, name: displayName(u) });
    }
    return json({ success: false, message: 'בחירה לא מוכרת — רעננו את הדף ונסו שוב' }, { status: 400 });
};
