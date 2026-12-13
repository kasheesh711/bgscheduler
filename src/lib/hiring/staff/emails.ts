import { hiringEmail } from "../email";
import { ZONE } from "../model";

/** Staff (office) emails: the BeGifted shell with the "Careers" line, no tutor process steps. They name the team, not a person. */
const when = (date: Date) =>
  date.toLocaleString("en-GB", { timeZone: ZONE, weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
const clock = (date: Date) => date.toLocaleTimeString("en-GB", { timeZone: ZONE, hour: "2-digit", minute: "2-digit" });
const day = (date: Date) => date.toLocaleDateString("en-GB", { timeZone: ZONE, weekday: "long", day: "numeric", month: "long" });

type Where = { mode: "meet" | "onsite"; meetUrl: string | null; location: string };
const what = (mode: "meet" | "onsite", minutes: number) =>
  mode === "meet" ? `a ${minutes}-minute Google Meet video call` : `a ${minutes}-minute interview at the BeGifted office`;
const place = (where: Where) =>
  where.mode === "meet" ? { label: "Where", value: where.meetUrl ? `Google Meet: ${where.meetUrl}` : "Google Meet" } : { label: "Where", value: where.location };

export function staffInviteEmail(input: { name: string; role: string; mode: "meet" | "onsite"; minutes: number; link: string; closes: Date; rebook?: boolean }) {
  return hiringEmail({
    category: "Careers",
    subject: input.rebook ? `Please choose a new interview time: ${input.role}` : `Book your interview: ${input.role}`,
    preheader: `Choose a time for ${what(input.mode, input.minutes)} with BeGifted.`,
    title: input.rebook ? "Please choose a new time" : "Book your interview",
    hero: "r1",
    name: input.name,
    paragraphs: input.rebook
      ? [`We are sorry: we cannot keep your interview time for the ${input.role} role. Please choose a new time with the button below.`]
      : [`Thank you for your application for the ${input.role} role at BeGifted Education. We would like to meet you.`,
        `The interview is ${what(input.mode, input.minutes)}. Please choose a time that suits you.`],
    action: { label: "Choose your interview time", url: input.link },
    details: [{ label: "Link open until", value: `${day(input.closes)} (Bangkok)` }],
    after: ["All times are Bangkok time.", "The BeGifted team"],
  });
}

export function staffConfirmedEmail(input: { name: string; role: string; start: Date; end: Date; moveLink: string | null; moved?: boolean } & Where) {
  return hiringEmail({
    category: "Careers",
    subject: input.moved ? `Your interview has moved: ${input.role}` : `Your interview is confirmed: ${input.role}`,
    preheader: `${when(input.start)} (Bangkok).`,
    title: input.moved ? "Your interview has moved" : "Your interview is confirmed",
    hero: "r1",
    name: input.name,
    paragraphs: [input.moved
      ? `Your interview for the ${input.role} role has moved. The new time is below.`
      : `Thank you for booking. Your interview for the ${input.role} role is confirmed.`],
    details: [{ label: "Time", value: `${when(input.start)}–${clock(input.end)} (Bangkok)` }, place(input)],
    ...(input.moveLink && { action: { label: "Move your interview", url: input.moveLink } }),
    after: [
      input.moveLink ? "You can move this interview once, up to 24 hours before it starts." : "To change this time, use the contact link below.",
      ...(input.mode === "meet" ? ["Please join from a quiet place, with your camera and microphone on."] : ["Please arrive 10 minutes early."]),
      "The BeGifted team",
    ],
  });
}

export function staffCancelledEmail(input: { name: string; role: string; start: Date }) {
  return hiringEmail({
    category: "Careers",
    subject: `Your interview is cancelled: ${input.role}`,
    preheader: `The interview on ${when(input.start)} will not take place.`,
    title: "Your interview is cancelled",
    hero: "r1",
    name: input.name,
    paragraphs: [`We cancelled your interview for the ${input.role} role on ${when(input.start)} (Bangkok).`, "If you have questions, use the contact link below."],
    after: ["The BeGifted team"],
  });
}
