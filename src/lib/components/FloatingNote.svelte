<script lang="ts">
    // הודעת כשל צפה (ראו $lib/safeEnhance): נראית בכל מיקום גלילה, נעלמת לבד או בלחיצה
    import { floatingNote, hideFloatingNote } from '$lib/floatingNote.svelte';
</script>

{#if floatingNote.message}
    <div role="alert" class="floating-note" dir="rtl">
        <span>{floatingNote.message}</span>
        <button type="button" onclick={hideFloatingNote} aria-label="סגירה">✕</button>
    </div>
{/if}

<style>
    .floating-note {
        position: fixed;
        bottom: 1rem;
        left: 0;
        right: 0;
        margin-inline: auto;
        width: fit-content;
        max-width: min(92vw, 34rem);
        z-index: 1000;
        display: flex;
        align-items: flex-start;
        gap: 0.75rem;
        padding: 0.65rem 0.9rem;
        border-radius: 0.9rem;
        border: 1px solid rgba(248, 113, 113, 0.55);
        background: #3b0d0d;
        color: #fecaca;
        font-size: 0.875rem;
        line-height: 1.4;
        box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
    }
    .floating-note button {
        flex-shrink: 0;
        cursor: pointer;
        color: #fca5a5;
    }
    .floating-note button:hover {
        color: #fff;
    }
</style>
