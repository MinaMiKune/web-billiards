import { AuthoritativeSession } from "@billiards/session";
import type { SessionFactory } from "./Session";

export const createAuthoritativeSession: SessionFactory = (options) => AuthoritativeSession.create(options);
