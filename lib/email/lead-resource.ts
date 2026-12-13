import nodemailer from "nodemailer";

/**
 * The email a new lead gets with the resource link, in the account's own look
 * (from name, logo, colour). Sent only to someone who just typed this address
 * into the DM to ask for it: transactional, never a list.
 *
 * Uses the instance's own mail route: EMAIL_SERVER (SMTP) when set, otherwise
 * Resend with RESEND_API_KEY, from the EMAIL_FROM address.
 */
export interface LeadEmail {
  to: string;
  fromName: string;
  logoUrl?: string | null;
  color?: string | null;
  heading: string;
  body: string;
  links: { label: string; url: string }[];
  accountUsername: string;
}

function escape(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function fromAddress(): string | null {
  const from = process.env.EMAIL_FROM ?? "";
  const m = from.match(/<([^>]+)>/);
  return (m ? m[1] : from).trim() || null;
}

export function renderLeadEmail(e: LeadEmail): { subject: string; html: string; text: string } {
  const color = /^#[0-9a-f]{6}$/i.test(e.color ?? "") ? (e.color as string) : "#111111";
  const buttons = e.links
    .map(
      (l) =>
        `<p style="margin:24px 0"><a href="${escape(l.url)}" style="background:${color};color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:600;display:inline-block">${escape(l.label)}</a></p>`
    )
    .join("");
  const logo = e.logoUrl
    ? `<img src="${escape(e.logoUrl)}" alt="${escape(e.fromName)}" style="max-height:48px;margin-bottom:24px">`
    : "";
  const html = `<!doctype html><html><body style="margin:0;background:#f6f6f6;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#111"><div style="max-width:520px;margin:0 auto;padding:32px 24px"><div style="background:#fff;border-radius:12px;padding:32px">${logo}<h1 style="font-size:20px;margin:0 0 12px">${escape(e.heading)}</h1><p style="font-size:15px;line-height:1.5;margin:0">${escape(e.body)}</p>${buttons}</div><p style="font-size:12px;color:#777;margin:16px 4px">You asked for this in a message to @${escape(e.accountUsername)} on Instagram. This is a one-off email; you are not on a list.</p></div></body></html>`;
  const text = `${e.heading}\n\n${e.body}\n\n${e.links.map((l) => `${l.label}: ${l.url}`).join("\n")}\n\nYou asked for this in a message to @${e.accountUsername} on Instagram.`;
  return { subject: e.heading, html, text };
}

export async function sendLeadEmail(e: LeadEmail): Promise<void> {
  const { subject, html, text } = renderLeadEmail(e);
  await sendMail({ fromName: e.fromName, to: e.to, subject, html, text });
}

/** One email through the instance's own mail route (the one sign-in links use). Returns the route that took it. */
export async function sendMail(m: { fromName: string; to: string; subject: string; html: string; text: string }): Promise<"smtp" | "resend"> {
  const address = fromAddress();
  if (!address) throw new Error("EMAIL_FROM is not set");
  const from = `${m.fromName.replace(/[<>"]/g, "")} <${address}>`;
  if (process.env.EMAIL_SERVER) {
    await nodemailer.createTransport(process.env.EMAIL_SERVER).sendMail({ from, to: m.to, subject: m.subject, html: m.html, text: m.text });
    return "smtp";
  }
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new Error("No mail route: set EMAIL_SERVER or RESEND_API_KEY");
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [m.to], subject: m.subject, html: m.html, text: m.text }),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}`);
  return "resend";
}

export function escapeHtml(s: string): string {
  return escape(s);
}
