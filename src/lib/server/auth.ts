// ============================================================
// auth.ts - פונקציות הרשאה
//
// שני תפקידים: rating_admin (אדמין האתר — כל פעולות המודרציה) מעל
// super_admin (מנהל ראשי — גם מינוי אדמינים ומחיקות לצמיתות).
// התפקיד נשמר בשדה role של community-users, שהאתר הזה בלבד קורא.
// ============================================================

import type { Session } from '@auth/core/types';
import { error } from '@sveltejs/kit';
import { viewingAsUser, viewingAsAdmin } from './viewAs';

type UserRole = 'user' | 'rating_admin' | 'super_admin';

// בעל האתר — סופר-אדמין תמיד, גם אם הרשומה ב-DB עוד בלי תפקיד
const OWNER_EMAIL = 'yahavanter@gmail.com';

/** האם המשתמש סופר-אדמין */
export function isSuperAdmin(session: Session | null): boolean {
    if (viewingAsUser()) return false; // מנהל/ת במצב "תצוגת משתמש רגיל"
    if (viewingAsAdmin()) return false;
    if (session?.user?.role === 'super_admin') return true;
    return (session?.user?.email ?? '').trim().toLowerCase() === OWNER_EMAIL;
}

/** האם למשתמש יש הרשאות אדמין כלשהן (אדמין האתר או מנהל ראשי) */
export function isAdmin(session: Session | null): boolean {
    if (viewingAsUser()) return false; // מנהל/ת במצב "תצוגת משתמש רגיל"
    if (isSuperAdmin(session)) return true;
    const role = session?.user?.role as string | undefined;
    if (viewingAsAdmin() && (role === 'super_admin' || (session?.user?.email ?? '').trim().toLowerCase() === OWNER_EMAIL)) return true;
    // neighborhood_admin — ערך שנשמר ממינויים ישנים בפאנל הזה (לפני שהתפקיד
    // קיבל שם משלו); ממשיכים לכבד אותו, ועדכון הבא מהפאנל כותב rating_admin.
    return role === 'rating_admin' || role === 'neighborhood_admin';
}

/** תפקיד הניהול לתצוגה (סרגל הניווט ופאנל האזור האישי); null = משתמש רגיל */
export function adminRoleOf(session: Session | null): 'super_admin' | 'admin' | null {
    if (isSuperAdmin(session)) return 'super_admin';
    return isAdmin(session) ? 'admin' : null;
}

/** דרוש הרשאת אדמין - זורק 403 אם אין */
export function requireAdmin(session: Session | null): void {
    if (!isAdmin(session)) {
        throw error(403, 'אין לך הרשאה לבצע פעולה זו');
    }
}

/** דרוש סופר-אדמין - זורק 403 אם אין */
export function requireSuperAdmin(session: Session | null): void {
    if (!isSuperAdmin(session)) {
        throw error(403, 'נדרשת הרשאת מנהל ראשי');
    }
}

/** קבלת תפקיד בעברית */
export function getRoleLabel(role: UserRole | string | undefined): string {
    switch (role) {
        case 'super_admin':        return 'מנהל ראשי';
        case 'rating_admin':
        case 'neighborhood_admin': return 'אדמין האתר';
        default:                   return 'משתמש';
    }
}
