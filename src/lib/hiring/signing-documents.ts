import { head } from "@vercel/blob";
import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { z } from "zod";
import { HiringError, MAX_PORTFOLIO_BYTES, PORTFOLIO_TYPES, SIGNING_DOCUMENTS } from "./model";

const document = z.object({ kind: z.enum(Object.keys(SIGNING_DOCUMENTS) as (keyof typeof SIGNING_DOCUMENTS)[]), id: z.uuid() });
export const signingFiles = z.array(document).max(20);
export const signingPath = (decisionId: string, file: z.infer<typeof document>) =>
  `hiring-signing/${decisionId}/${file.kind}/${file.id}`;

export function signingUpload(request: Request, body: HandleUploadBody, decisionId: string) {
  return handleUpload({
    request, body,
    onBeforeGenerateToken: async (pathname) => {
      const [, , kind, id] = pathname.split("/");
      if (pathname !== signingPath(decisionId, document.parse({ kind, id })))
        throw new HiringError(400, "Invalid signing document.");
      return { allowedContentTypes: [...PORTFOLIO_TYPES], maximumSizeInBytes: MAX_PORTFOLIO_BYTES,
        addRandomSuffix: false, allowOverwrite: false, validUntil: Date.now() + 120_000 };
    },
  });
}

export async function verifySigningFiles(decisionId: string, files: z.infer<typeof signingFiles>) {
  if (!files.some(f => f.kind === "id") || !files.some(f => f.kind === "house"))
    throw new HiringError(400, "Upload your ID card and house registration.");
  await Promise.all(files.map(async file => {
    const path = signingPath(decisionId, file);
    const blob = await head(path).catch(() => null);
    if (!blob || blob.pathname !== path || !blob.size || blob.size > MAX_PORTFOLIO_BYTES ||
        !PORTFOLIO_TYPES.some(type => type === blob.contentType))
      throw new HiringError(400, "We could not verify your documents. Upload them again.");
  }));
}
