// ============================================================
// formFeedback.ts — טפסים סלחניים (ראו ~/.claude/patterns/forgiving-forms.md)
//
// למה: בדפדפני-פנים של וואטסאפ/טלגרם בועת ה-required של הדפדפן לא מוצגת, ושגיאת
// שרת שנכתבה בראש הדף נשארת מחוץ למסך — והלחיצה נראית כאילו לא עשתה כלום.
// בנוסף, תקלת רשת ב-use:enhance מרנדרת דף שגיאה ומוחקת את מה שהוקלד.
//
// כאן, לכל טופס:
//   • הטופס מסומן novalidate, והבדיקה היא שלנו — רק שדות חובה (שדה אופציונלי
//     עם ערך מוזר לא חוסם שליחה; השרת מתאים אותו).
//   • ההודעה (חסר למלא / כשל שרת / תקלת רשת) נכתבת ליד הכפתור, והמסך נגלל אליה.
//   • תקלת רשת או כשל שרת לא קוראים ל-update(): הטופס נשאר מלא ופעיל.
//   • הכפתור לא נתקע: busy מתאפס תמיד ב-finally.
//
// שימוש:
//   <form method="POST" novalidate use:enhance={forgivingEnhance({ ... })}>
//   ... <FormNote id="x-feedback" message={note} items={noteItems} />
//   <button disabled={busy}>
// ============================================================

import { tick } from 'svelte';
import type { ActionResult, SubmitFunction } from '@sveltejs/kit';

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

export const NET_ERROR =
    'השליחה לא הגיעה לשרת — תקלת רשת או תקלה זמנית. מה שמילאתם נשאר בטופס, נסו שוב בעוד רגע.';
export const TOO_BIG_ERROR = 'הבקשה גדולה מדי לשליחה. קצרו את הטקסט או הקטינו קבצים ונסו שוב.';
export const GENERIC_ERROR = 'הפעולה לא הושלמה. מה שמילאתם נשאר בטופס — נסו שוב.';

function labelOf(el: Field, labels: Record<string, string>): string {
    return (
        labels[el.name] ||
        el.getAttribute('aria-label') ||
        el.closest('label')?.querySelector('span')?.textContent?.replace(/[*:]/g, '').trim() ||
        'שדה חובה'
    );
}

/**
 * שדות החובה שחסרים או לא תקינים (required בלבד).
 * `:invalid` לבד תופס גם form ו-fieldset, לכן מסננים לשדות בלבד; שדה אופציונלי
 * (כמו אימייל למעקב עם ערך לא תקין) לא נספר — הוא לא אמור לעצור שליחה.
 */
export function missingFields(
    form: HTMLFormElement,
    labels: Record<string, string> = {},
): { fields: Field[]; items: string[] } {
    const seen = new Set<string>();
    const fields: Field[] = [];
    const items: string[] = [];
    for (const el of form.querySelectorAll<Field>('input:invalid, select:invalid, textarea:invalid')) {
        if (!el.required) continue;
        // קבוצת רדיו אחת = שדה אחד בהודעה
        const key = el.name || el.id;
        if (key && seen.has(key)) continue;
        if (key) seen.add(key);
        const label = labelOf(el, labels);
        const v = el.validity;
        let text = label;
        if (!v.valueMissing && v.tooShort && 'minLength' in el) text = `${label} (לפחות ${el.minLength} תווים)`;
        else if (!v.valueMissing && v.typeMismatch) text = `${label} (כתובת תקינה)`;
        else if (!v.valueMissing && v.patternMismatch) text = `${label} (פורמט לא תקין)`;
        fields.push(el);
        items.push(text);
    }
    return { fields, items };
}

/** גולל אל תיבת המשוב (אחרי שנרנדרה) כדי שהמשתמש יראה אותה איפה שלחץ */
export async function showFeedback(id: string): Promise<void> {
    await tick();
    document.getElementById(id)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

export interface ForgivingOptions {
    /** מזהה תיבת המשוב שליד הכפתור (לגלילה אליה). פונקציה — כשהמזהה תלוי בכרטיס/שורה */
    feedbackId: string | (() => string);
    /** שמות קצרים לשדות לפי name, להודעת "חסר למלא" */
    labels?: Record<string, string>;
    /** כתיבת ההודעה (ריק = ניקוי). items — רשימת השדות החסרים */
    setNote: (message: string, items?: string[]) => void;
    setBusy: (busy: boolean) => void;
    /** שליחה כבר בדרך (לחיצה כפולה, Enter) — לא שולחים שוב */
    isBusy?: () => boolean;
    /**
     * בדיקה נוספת אחרי שדות החובה (למשל "הסיסמאות לא זהות"). מחזירים הודעה כדי לעצור את
     * השליחה ולהציג אותה ליד הכפתור; `field` מקבל פוקוס.
     */
    check?: (form: HTMLFormElement) => { message: string; field?: HTMLElement | null } | null | void;
    /** הטקסט להצגה מתוך תשובת כשל של השרת; ברירת מחדל: data.error */
    failureMessage?: (data: Record<string, unknown> | undefined) => string | undefined;
    /** עם כל כשל שרת (לפני הצגת ההודעה) — למשל לשמור קוד שגיאה להצגת כפתור פעולה */
    onFailure?: (data: Record<string, unknown> | undefined) => void;
    /**
     * הצלחה / הפניה, לפני העדכון של הדף. אפשר להחזיר false כדי לדלג על update()
     * (למשל כשממשיכים לשלב הבא, כמו signIn אחרי שהשרת אישר את הפרטים).
     */
    onSuccess?: (ctx: {
        formElement: HTMLFormElement;
        result: ActionResult;
    }) => void | boolean | Promise<void | boolean>;
    /** האם לאפס את הטופס אחרי הצלחה (ברירת מחדל של SvelteKit: כן) */
    reset?: boolean;
    /** שאלת אישור לפני שליחה (מחיקה); ביטול עוצר את השליחה */
    confirmText?: string;
}

/**
 * SubmitFunction ל-use:enhance: בדיקת שדות חובה, משוב ליד הכפתור, תקלת רשת שלא
 * מוחקת את הטופס, וכפתור שלא נתקע.
 * כשל שרת (fail) לא קורא ל-update(): ערכי הטופס נשארים כמו שהוקלדו, וההודעה
 * מוצגת במקום אחד — ליד הכפתור.
 */
export function forgivingEnhance(o: ForgivingOptions): SubmitFunction {
    const fid = () => (typeof o.feedbackId === 'function' ? o.feedbackId() : o.feedbackId);
    return ({ formElement, cancel }) => {
        if (o.isBusy?.()) return cancel();
        if (o.confirmText && !window.confirm(o.confirmText)) return cancel();

        const { fields, items } = missingFields(formElement, o.labels);
        if (fields.length) {
            o.setNote('חסר למלא:', items);
            fields[0].focus({ preventScroll: true });
            void showFeedback(fid());
            return cancel();
        }

        const problem = o.check?.(formElement);
        if (problem) {
            o.setNote(problem.message);
            problem.field?.focus({ preventScroll: true });
            void showFeedback(fid());
            return cancel();
        }

        o.setNote('');
        o.setBusy(true);
        return async ({ result, update }) => {
            let scroll = false;
            try {
                if (result.type === 'error') {
                    // תקלת רשת / גוף גדול מדי / שרת שלא ענה: לא מרנדרים דף שגיאה
                    o.setNote(result.status === 413 ? TOO_BIG_ERROR : NET_ERROR);
                    scroll = true;
                } else if (result.type === 'failure') {
                    const data = result.data as Record<string, unknown> | undefined;
                    o.onFailure?.(data);
                    const picked = o.failureMessage
                        ? o.failureMessage(data)
                        : typeof data?.error === 'string'
                          ? data.error
                          : '';
                    o.setNote(picked || GENERIC_ERROR);
                    scroll = true;
                } else {
                    const proceed = await o.onSuccess?.({ formElement, result });
                    if (proceed !== false) await update({ reset: o.reset });
                }
            } finally {
                o.setBusy(false);
            }
            if (scroll) await showFeedback(fid());
        };
    };
}
