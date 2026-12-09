// safeEnhance.ts — מחליף את `enhance` של SvelteKit בעמודי הניהול ובכפתורי הפעולה (ראו
// ~/.claude/patterns/forgiving-forms.md). אותו חתימה בדיוק, בלי שינוי בשימוש (`use:enhance`).
//
// מה זה מוסיף למה שכבר היה בכל עמוד:
//  • תקלת רשת / גוף גדול מדי (result.type === 'error') לא מרנדרת דף שגיאה ולא מוחקת את העמוד
//    — מוצגת הודעה צפה. ה-callback של העמוד כן רץ (עם update מנוטרל), כדי שכפתור לא יישאר תקוע.
//  • כשל שרת (fail) מוצג גם בהודעה צפה: באנר בראש עמוד ארוך נשאר מחוץ למסך, והלחיצה
//    נראית כאילו לא עשתה כלום. הבאנר הקיים נשאר כמו שהיה.
//
// טפסים עם שדות להקלדה משתמשים ב-`forgivingEnhance` ($lib/formFeedback) עם תיבת משוב ליד הכפתור.

import { enhance as kitEnhance } from '$app/forms';
import type { SubmitFunction } from '@sveltejs/kit';
import { GENERIC_ERROR, NET_ERROR, TOO_BIG_ERROR } from '$lib/formFeedback';
import { showFloatingNote } from '$lib/floatingNote.svelte';

/** הודעת הכשל מתוך נתוני ה-fail: המפתח משתנה בין הטפסים (error / recordError / reportError…) */
function pickMessage(data: unknown): string {
    if (data && typeof data === 'object') {
        for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
            if (/error$/i.test(key) && typeof value === 'string' && value) return value;
        }
    }
    return GENERIC_ERROR;
}

export function enhance(form: HTMLFormElement, submit?: SubmitFunction) {
    const wrapped: SubmitFunction = async (input) => {
        const callback = await submit?.(input);
        return async (opts) => {
            const { result } = opts;
            if (result.type === 'error') {
                showFloatingNote(result.status === 413 ? TOO_BIG_ERROR : NET_ERROR);
                if (callback) await callback({ ...opts, update: async () => {} });
                return;
            }
            if (result.type === 'failure') showFloatingNote(pickMessage(result.data));
            if (callback) await callback(opts);
            else await opts.update();
        };
    };
    return kitEnhance(form, wrapped);
}
