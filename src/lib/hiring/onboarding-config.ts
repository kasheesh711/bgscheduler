import { HiringError } from "./model";

export const lineUserIdPattern = /^U[0-9a-f]{32}$/;
export const lineGroupIdPattern = /^C[0-9a-f]{32}$/;

export function onboardingEnabled() {
  return process.env.HIRING_ONBOARDING_ENABLED === "true"
    && Boolean(process.env.HIRING_LINE_LOGIN_ID && process.env.HIRING_LINE_LOGIN_SECRET);
}

export function hiringOrigin() {
  return new URL(process.env.APP_BASE_URL || "https://bgscheduler.vercel.app").origin;
}

export function expertsGroup() {
  const id = process.env.EXPERTS_LINE_GROUP_ID?.trim();
  const name = process.env.EXPERTS_LINE_GROUP_NAME?.trim();
  const bot = process.env.EXPERTS_LINE_BOT;
  return id && lineGroupIdPattern.test(id) && name && (bot === "tutors" || bot === "parent")
    ? { id, name, tutorBot: bot === "tutors" }
    : null;
}

export function requireExpertsGroup() {
  const group = expertsGroup();
  if (!group) throw new HiringError(503, "Configure the Experts LINE group first.");
  return group;
}

export function tutorGroupTemplate() {
  const name = process.env.HIRING_TUTOR_GROUP_TEMPLATE?.trim();
  const admins = [...new Set((process.env.HIRING_TUTOR_GROUP_ADMINS ?? "").split(",").map((value) => value.trim()).filter(Boolean))];
  return name && admins.length ? { name, admins } : null;
}

export function tutorGroupName(preferredName: string) {
  return `Kru ${preferredName} x BeGifted`;
}

export type CardRunConfig = { starterDesignId: string; folderId: string; alertLineId: string; toolPrefix: string };

/** The profile card run's settings, or null when it is off or an id is missing. */
export function cardRunConfig(env: Record<string, string | undefined> = process.env): CardRunConfig | null {
  const starterDesignId = env.HIRING_CARD_STARTER_DESIGN_ID?.trim();
  const folderId = env.HIRING_CARD_FOLDER_ID?.trim();
  const alertLineId = env.HIRING_CARD_ALERT_LINE_ID?.trim();
  if (env.HIRING_CARD_ENABLED !== "true" || !starterDesignId || !folderId || !alertLineId || !lineUserIdPattern.test(alertLineId)) return null;
  return { starterDesignId, folderId, alertLineId, toolPrefix: env.HIRING_CARD_TOOL_PREFIX?.trim() || "mcp__claude_ai_Canva__" };
}
