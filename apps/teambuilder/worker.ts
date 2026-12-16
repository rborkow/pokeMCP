// eslint-disable-next-line @typescript-eslint/ban-ts-comment -- The module is absent before OpenNext builds it.
// @ts-ignore OpenNext generates this JavaScript entry point at build time.
import handler from "./.open-next/worker.js";
import { apexRedirect } from "./src/lib/apex-redirect";
import { REVIEW_VIDEO_PATH, serveReviewVideo } from "./src/lib/review-video";

export default {
    async fetch(request, env, ctx) {
        const redirect = apexRedirect(request);
        if (redirect) return redirect;
        if (new URL(request.url).pathname === REVIEW_VIDEO_PATH) {
            return serveReviewVideo(request, env.ASSETS);
        }
        return handler.fetch(request, env, ctx);
    },
} satisfies ExportedHandler<Env>;
