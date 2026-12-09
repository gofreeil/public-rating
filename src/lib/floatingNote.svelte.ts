// floatingNote.svelte.ts — הודעת כשל צפה, למקומות שאין להם תיבת משוב ליד הכפתור
// (למשל כפתורי ניהול בתוך רשימה ארוכה: באנר בראש הדף נשאר מחוץ למסך, והלחיצה נראית
// כאילו לא עשתה כלום). מוצגת ע"י <FloatingNote /> שבתבנית הראשית; נעלמת לבד.
// נקראת רק מהדפדפן (מתוך callback של טופס), ולכן המצב המשותף בשרת לא נוגע בבקשות.

export const floatingNote = $state({ message: '' });

let timer: ReturnType<typeof setTimeout> | undefined;

export function showFloatingNote(message: string, ms = 10_000): void {
    floatingNote.message = message;
    clearTimeout(timer);
    timer = setTimeout(() => (floatingNote.message = ''), ms);
}

export function hideFloatingNote(): void {
    clearTimeout(timer);
    floatingNote.message = '';
}
