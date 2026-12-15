<script lang="ts">
    import { adPopup, closeAdPopup } from '$lib/adPopupStore';
    import MobileAdCard from '$lib/components/MobileAdCard.svelte';
    import { goto } from '$app/navigation';
    import { onDestroy } from 'svelte';

    let popup = $state<{ ad: any; pendingHref?: string } | null>(null);
    let countdown = $state(5);
    let timer: ReturnType<typeof setInterval> | null = null;

    const unsubscribe = adPopup.subscribe(val => {
        popup = val;
        if (val) {
            countdown = 5;
            if (timer) clearInterval(timer);
            timer = setInterval(() => {
                countdown -= 1;
                if (countdown <= 0) {
                    handleClose();
                }
            }, 1000);
        } else {
            if (timer) { clearInterval(timer); timer = null; }
        }
    });

    function handleClose() {
        const href = popup?.pendingHref;
        closeAdPopup();
        if (href) goto(href);
    }

    onDestroy(() => {
        unsubscribe();
        if (timer) clearInterval(timer);
    });
</script>

{#if popup}
<!-- מוצג רק במובייל -->
<div class="lg:hidden" dir="rtl">
    <!-- Overlay -->
    <button
        class="fixed inset-0 bg-black/70 z-[2000] cursor-pointer"
        style="border: none; padding: 0;"
        onclick={handleClose}
        aria-label="סגור פרסומת"
    ></button>

    <!-- Popup -->
    <div class="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-[2001] w-[90vw] max-w-sm rounded-2xl overflow-hidden shadow-2xl">

        <!-- Countdown progress bar -->
        <div class="absolute top-0 left-0 right-0 h-1 bg-white/20 z-10">
            <div
                class="h-full bg-purple-500 transition-[width] duration-1000 ease-linear"
                style="width: {(countdown / 5) * 100}%"
            ></div>
        </div>

        {#if popup.ad.card?.style?.readyMade}
        <!-- פרסומת מוכנה: התמונה שהמפרסם עיצב (ריבוע 1:1, READY_MADE_MOBILE)
             כמו שהיא, וכולה קישור. בלי קובץ לנייד מוצג קובץ המחשב, מוקטן. -->
        <button
            onclick={handleClose}
            class="close-countdown"
            aria-label="סגור"
        >
            {countdown}
        </button>
        <a href={popup.ad.href}
           target={popup.ad.internal ? undefined : "_blank"}
           rel={popup.ad.internal ? undefined : "noopener noreferrer"}
           aria-label={popup.ad.title}
           onclick={() => closeAdPopup()}
           class="block aspect-square w-full bg-[#0f172a]">
            <img src={popup.ad.image} alt={popup.ad.title} decoding="async" class="h-full w-full object-contain" />
        </a>
        {:else if popup.ad.card}
        <!-- פרסומת משולמת: אותו כרטיס בדיוק כמו התצוגה בשלב 7 בבילדר -->
        <MobileAdCard
            title={popup.ad.title}
            subtitle={popup.ad.description}
            cta={popup.ad.cta}
            image={popup.ad.image}
            imageFit={popup.ad.imageFit ?? { x: 50, y: 50, z: popup.ad.imageScale ?? 1 }}
            logo={popup.ad.card.logo}
            gradient={popup.ad.card.gradient}
            st={popup.ad.card.style}
            showCta={!!popup.ad.cta}
            {countdown}
            onclose={handleClose}
            href={popup.ad.href}
            target={popup.ad.internal ? undefined : "_blank"}
            rel={popup.ad.internal ? undefined : "noopener noreferrer"}
            onctaclick={() => closeAdPopup()}
        />
        {:else}
        <!-- Close button with countdown -->
        <button
            onclick={handleClose}
            class="close-countdown"
            aria-label="סגור"
        >
            {countdown}
        </button>

        <!-- Ad image. בלי CTA (כרטיס מוצר מהחנות) - התמונה היא הקישור -->
        {#snippet adImage(src: string)}
            <img
                {src}
                alt=""
                decoding="async"
                class="w-full h-full object-cover"
            />
            <div class="absolute inset-0 bg-gradient-to-t from-black/80 to-transparent"></div>
        {/snippet}
        {#if popup.ad.cta}
            <div class="relative h-44 w-full">
                {@render adImage(popup.ad.image)}
            </div>
        {:else}
            <a href={popup.ad.href}
               target={popup.ad.internal ? undefined : "_blank"}
               rel={popup.ad.internal ? undefined : "noopener noreferrer"}
               aria-label={popup.ad.title}
               onclick={() => closeAdPopup()}
               class="relative block h-44 w-full">
                {@render adImage(popup.ad.image)}
            </a>
        {/if}

        <!-- Ad content -->
        <div class="bg-[#0f172a] p-4">
            <!-- מודעה משולמת נושאת גרדיאנט CSS מהרשימה הסגורה (colorCss);
                 פרסומות הרשת ממשיכות עם מחלקות ה-Tailwind שב-color -->
            <h3
                class="text-lg font-black bg-clip-text text-transparent mb-1 leading-tight {popup.ad.colorCss ? '' : 'bg-gradient-to-r ' + popup.ad.color}"
                style:background-image={popup.ad.colorCss || undefined}
            >
                {popup.ad.title}
            </h3>
            <p class="text-gray-300 text-sm leading-snug" class:mb-3={!!popup.ad.cta}>{popup.ad.description}</p>
            {#if popup.ad.cta}
            <!-- דף נחיתה של מפרסם משולם הוא יעד פנימי (/ads/<id>) ונפתח
                 באותה לשונית; אתרי הרשת ממשיכים להיפתח בלשונית חדשה. -->
            <a
                href={popup.ad.href}
                target={popup.ad.internal ? undefined : "_blank"}
                rel={popup.ad.internal ? undefined : "noopener noreferrer"}
                aria-label="{popup.ad.cta} – {popup.ad.title}{popup.ad.internal ? '' : ' (נפתח בחלון חדש)'}"
                onclick={() => closeAdPopup()}
                class="block w-full text-center py-2.5 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 text-white text-sm font-bold hover:from-purple-500 hover:to-indigo-500 transition-all"
            >
                ← {popup.ad.cta}
            </a>
            {/if}
        </div>
        {/if}
    </div>
</div>
{/if}

<style>
    .close-countdown {
        position: absolute;
        top: 0.5rem;
        left: 0.5rem;
        z-index: 10;
        width: 2rem;
        height: 2rem;
        border-radius: 50%;
        background: rgba(0, 0, 0, 0.55);
        border: 1px solid rgba(255, 255, 255, 0.25);
        color: #fff;
        font-size: 0.8rem;
        font-weight: 700;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
        transition: background 0.2s;
    }
    .close-countdown:hover {
        background: rgba(0, 0, 0, 0.8);
    }
</style>
