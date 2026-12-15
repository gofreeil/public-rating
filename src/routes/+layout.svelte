<script lang="ts">
	import "../app.css";
	import "flag-icons/css/flag-icons.min.css";
	import "$lib/i18n";
	import ProfileQuickMenu from '$lib/components/ProfileQuickMenu.svelte';
	import Header from "$lib/components/Header.svelte";
	import ViewAsUser from "$lib/components/ViewAsUser.svelte";
	import NavBar from "$lib/components/rating/NavBar.svelte";
	import MobileSponsored from "$lib/components/rating/MobileSponsored.svelte";
	import RightAdBanner from "$lib/components/RightAdBanner.svelte";
	import AdsSidebar from "$lib/components/AdsSidebar.svelte";
	import Footer from "$lib/components/Footer.svelte";
	import CoinAnimation from "$lib/components/CoinAnimation.svelte";
	import MobileAdsDrawer from "$lib/components/MobileAdsDrawer.svelte";
	import MobileAdPopup from "$lib/components/MobileAdPopup.svelte";
	import WelcomeScreen from "$lib/components/WelcomeScreen.svelte";
	import FloatingNote from "$lib/components/FloatingNote.svelte";
	import { signOut } from "@auth/sveltekit/client";
	import { goto, beforeNavigate } from "$app/navigation";
	import { page, navigating } from "$app/state";
	import { closeAdPopup } from "$lib/adPopupStore";

	let { children, data } = $props();

	// פרסומת פופ-אפ פתוחה לא שורדת ניווט - נסגרת ולא נתקעת מעל הדף הבא
	beforeNavigate(() => {
		closeAdPopup();
	});

	// ממפה את session.user לצורה שה-Header מצפה לה
	let currentUser = $derived(
		data.session?.user
			? {
				username:   data.session.user.name  ?? data.session.user.email ?? 'משתמש',
				avatar_url: (data.session.user as { avatar_url?: string }).avatar_url ?? data.session.user.image ?? null,
			  }
			: undefined
	);

	async function handleLogout() {
		await signOut({ redirectTo: '/' });
	}

	function handleShowAuth() {
		goto(`/login?redirect=${encodeURIComponent(page.url.pathname)}`);
	}

	// "צפה כ…" (ViewAsUser.svelte): בזמן צפייה הפס הצף מציע "חזרה", ולכן התפריט המהיר לא מציע החלפה
	let viewing = $state(false);
	$effect(() => {
		viewing = /(?:^|;\s*)view_as_on=/.test(document.cookie);
	});
	// גולש מחובר — אותו דף נטען מחדש; אורח — לדף הבית (דף אישי היה שולח להתחברות, וזו מבטלת את מצב האורח)
	async function viewAs(mode: 'member' | 'guest') {
		const res = await fetch('/api/view-as', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ mode })
		}).catch(() => null);
		const out = await res?.json().catch(() => null);
		if (!res?.ok || !out?.success) return alert(out?.message || 'לא הצלחנו להחליף תצוגה — בדקו את החיבור ונסו שוב');
		if (mode === 'member') location.reload();
		else location.href = '/';
	}
</script>

<svelte:head>
	<!-- כותרת גיבוי בלבד: כל דף ציבורי דורס אותה דרך <Seo> -->
	<title>דירוג ציבורי | יוצאים לחירות</title>
	<link rel="icon" href="/images/public-rating-icon.jpeg" type="image/jpeg" />
	<!-- tabnav: מושבת לבינתיים - לא רשום על הדומיין הנוכחי -->
	<!-- <script src="https://widget.tabnav.com/widget.min.js.gz" defer></script> -->
	<!-- <noscript>נדרש ג'אווה סקריפט כדי ש<a href="https://tabnav.com/he">הנגשת אתרים</a> תעבוד כראוי.</noscript> -->
</svelte:head>

<a href="#main-content" class="skip-link">דלג לתוכן הראשי</a>

<!-- פס התקדמות בזמן ניווט: SvelteKit נשאר על הדף הקודם עד שהחדש מוכן, ובלי סימן כלשהו הלחיצה מרגישה כאילו לא קרה כלום. הפס נדלק מיידית עם הלחיצה — משוב תוך כדי הטעינה, גם במחיר הבהוב קצר בניווט מהיר. -->
{#if navigating.to}
	<div class="nav-progress" role="status" aria-label="טוען…"></div>
{/if}

<!-- מסך פתיחה אחרי הרשמה / זיהוי ראשון — גלובלי, מופעל ע"י ?welcome ב-URL -->
<WelcomeScreen userName={data.session?.user?.name ?? ''} />
<!-- הודעת כשל צפה לכפתורי ניהול/פעולה בלי תיבת משוב משלהם ($lib/safeEnhance) -->
<FloatingNote />
<CoinAnimation />
<MobileAdsDrawer currentUser={currentUser} layoutUser={data.layoutUser} />
<MobileAdPopup />
<div class="min-h-screen flex flex-col bg-[#0f172a]">
	<!-- "צפה כ…" למנהלים (פס צף בפינה): גולש מחובר או אורח. השרת מחליף את הסשן עצמו, כאן רק הבחירה והחזרה -->
	<ViewAsUser admin={!!data.adminRole} />
<ProfileQuickMenu selector='header a[href^="/my-ratings"]'
	items={data.session?.user ? [{ href: '/my-ratings', icon: '⭐', label: 'הדירוגים שלי' }, { href: '/top-rated', icon: '🏆', label: 'המדורגים ביותר' }, { href: '/suggest', icon: '➕', label: 'הצעה להוספה' }, { href: '/search', icon: '🔍', label: 'חיפוש' }, ...(data.adminRole ? [{ href: '/my-ratings#admin', icon: '🛡️', label: 'ניהול' }] : [])] : []}
	views={data.adminRole && !viewing ? [{ icon: '👤', label: 'צפה כגולש מחובר', pick: () => viewAs('member') }, { icon: '👻', label: 'הכנס כאורח', pick: () => viewAs('guest') }] : []}
/>
	<Header
		currentUser={currentUser}
		onLogout={handleLogout}
		onShowAuth={handleShowAuth}
		pendingCount={data.pendingCount ?? 0}
	/>

	<NavBar loggedIn={Boolean(data.session?.user)} />

	<div class="layout-container flex-grow">
		<RightAdBanner />
		<main id="main-content" tabindex="-1" class="main-content">
			{@render children()}
			<!-- המקבילה של הטור הימני בנייד, שם הוא מוסתר -->
			<div class="mt-6">
				<MobileSponsored />
			</div>
		</main>
		<AdsSidebar />
	</div>

	<Footer />
</div>

<style>
	/* פס ההתקדמות של הניווט */
	.nav-progress {
		position: fixed;
		top: 0;
		left: 0;
		right: 0;
		height: 3px;
		z-index: 100;
		transform-origin: left center;
		background: linear-gradient(90deg, #4f46e5, #7c3aed, #f5d57a);
		animation: nav-progress 8s cubic-bezier(0.15, 0.85, 0.25, 1) forwards;
	}
	:global(html[dir="rtl"]) .nav-progress {
		transform-origin: right center;
	}
	@keyframes nav-progress {
		0% { transform: scaleX(0.04); opacity: 1; }
		25% { transform: scaleX(0.55); }
		60% { transform: scaleX(0.82); }
		100% { transform: scaleX(0.97); opacity: 1; }
	}
	@media (prefers-reduced-motion: reduce) {
		.nav-progress { animation-duration: 0s; transform: scaleX(1); opacity: 1; }
	}

	.layout-container {
		max-width: 1440px;
		margin: 0 auto;
		display: flex;
		gap: 2rem;
		padding: 2rem 2rem 0 2rem;
		width: 100%;
	}

	.main-content {
		flex: 1;
		min-width: 0;
	}

	@media (max-width: 1024px) {
		.layout-container {
			padding: 1rem;
			flex-direction: column;
		}
	}
</style>
