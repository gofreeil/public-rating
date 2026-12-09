<script lang="ts">
    // תיבת משוב ליד כפתור השליחה: שגיאה, "חסר למלא", או אישור קצר.
    // היא נמצאת צמוד לכפתור כדי שהמשתמש יראה אותה איפה שלחץ — שגיאה בראש הדף
    // נשארת מחוץ למסך, והלחיצה נראית כאילו לא עשתה כלום (ראו $lib/formFeedback).
    import type { Snippet } from 'svelte';

    let {
        id,
        message = '',
        items = [],
        tone = 'error',
        class: className = 'mb-3',
        children,
    }: {
        id: string;
        message?: string;
        items?: string[];
        tone?: 'error' | 'ok';
        /** מחלקות נוספות (ברירת מחדל: רווח תחתון, כי התיבה יושבת מעל הכפתור) */
        class?: string;
        /** תוכן נוסף מתחת להודעה — למשל כפתור פעולה ("התחברות") */
        children?: Snippet;
    } = $props();

    const cls = $derived(
        tone === 'ok'
            ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-300'
            : 'border-red-400/30 bg-red-500/10 text-red-300',
    );
</script>

{#if message || items.length}
    <div {id} role={tone === 'ok' ? 'status' : 'alert'} class="rounded-xl border px-3 py-2 text-sm {cls} {className}">
        {#if message}<p class="font-medium">{message}</p>{/if}
        {#if items.length}
            <ul class="mt-1 list-inside list-disc">
                {#each items as item, i (i)}
                    <li>{item}</li>
                {/each}
            </ul>
        {/if}
        {@render children?.()}
    </div>
{/if}
