import { auth } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { INBOX_OWNER } from "@/lib/hiring/contact";
import { authorizeInbox, hosted, issuer, noStore, validConsent } from "@/lib/hiring/inbox-oauth";

async function consent(request: Request) {
  const params = new URL(request.url).searchParams;
  const user = (await auth())?.user;
  if (!hosted(request) || user?.role !== "admin" || user.email?.trim().toLowerCase() !== INBOX_OWNER ||
    user.adminAccessVersion == null || (user.allowedPages && !user.allowedPages.includes("/hiring")) ||
    !validConsent(params)) return new Response("Open Hiring Inbox from your ChatGPT account and sign in as the owner.",
      { status: 403, headers: noStore });

  if (request.method === "POST") {
    if (request.headers.get("origin") !== issuer) return new Response(null, { status: 403 });
    const url = await authorizeInbox(getDb(), params, user.adminAccessVersion);
    if (!url) return new Response(null, { status: 403 });
    return new Response(null, { status: 303, headers: { ...noStore, Location: url.href } });
  }
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>Connect Hiring Inbox · BeGifted</title>
    <style>body{margin:0;background:#FAF9F4;color:#151932;font:17px/1.55 "DM Sans",system-ui,sans-serif}
    main{max-width:27rem;margin:7vh auto;padding:24px}img{width:145px}h1{font-size:30px;line-height:1.12}
    form{display:flex;align-items:center;gap:24px;flex-wrap:wrap;margin-top:24px}
    button{font:inherit;font-weight:600;border:0;background:#2526AC;color:white;padding:12px 20px;border-radius:8px;cursor:pointer}
    a{color:#2526AC}</style><main><img src="/brand/logo-horizontal.png" alt="BeGifted">
    <h1>Connect Hiring Inbox to ChatGPT?</h1>
    <p>ChatGPT can read candidate requests and send you updates. It can send standard replies and replacement links.
    It can move or cancel visits when the candidate confirms the change.</p>
    <p>You decide exceptions. Connect only if you started this request in your own ChatGPT account.</p>
    <form method="post"><button>Connect Hiring Inbox</button><a href="/hiring/inbox">Cancel</a></form></main></html>`,
  { headers: { ...noStore, "Referrer-Policy": "strict-origin", "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; img-src 'self'; style-src 'unsafe-inline'" } });
}

export { consent as GET, consent as POST };
