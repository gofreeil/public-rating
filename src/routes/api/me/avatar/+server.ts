import type { RequestHandler } from './$types';
import { getStrapiMe } from '$lib/server/strapiClient';
import { viewAsPerson } from '$lib/server/viewAsAuth';
import { myAvatarResponse } from '$lib/server/userAvatar';

/**
 * GET /api/me/avatar — תמונת פרופיל שהועלתה ידנית של המשתמש המחובר (ראה userAvatar.ts)
 * "התחבר כ…" (viewAs.ts) — התמונה של האדם שבשמו צופים (לפי המזהה), לא של המנהל/ת.
 */
export const GET: RequestHandler = async ({ locals }) => {
    if (locals.viewAs) {
        const u = locals.viewAs.guest ? undefined : await viewAsPerson(locals.viewAs.id).catch(() => undefined);
        return myAvatarResponse(u?.avatar_url);
    }
    const session = await locals.auth();
    const jwt = (session?.user as { strapiJwt?: string } | undefined)?.strapiJwt;
    const me = jwt ? await getStrapiMe(jwt) : null;
    return myAvatarResponse(me?.avatar_url);
};
