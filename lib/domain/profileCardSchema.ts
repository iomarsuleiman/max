import { z } from "zod";
import { profileCardPatterns, profileCardShapes, profileCardThemes, type ProfileCard } from "./profileCard";

/** Apart from ./profileCard so the app shell can draw a card without loading the validation library. */
export const profileCardSchema: z.ZodType<ProfileCard, unknown> = z.object({
  name: z.string().trim().min(1, "Give your card a name.").max(80),
  subtitle: z.string().trim().max(60).default(""),
  bio: z.string().trim().max(180).default(""),
  theme: z.enum(profileCardThemes),
  pattern: z.enum(profileCardPatterns),
  shape: z.enum(profileCardShapes).default("arch"),
  /** Max join date, assigned by the server from the workspace creation timestamp. */
  createdAt: z.number().nonnegative().max(8_640_000_000_000_000).optional(),
  /** Your place in line among everyone who joined Max, assigned by the server. */
  memberNumber: z.number().int().positive().max(1_000_000_000).optional(),
});
