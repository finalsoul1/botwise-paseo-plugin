import { KO_BOT } from "./ko-bot";
import { KO_BOTS } from "./ko-bots";
import { KO_OPERATIONS } from "./ko-operations";
import { KO_SETTINGS } from "./ko-settings";
import { KO_TEMPLATES } from "./ko-templates";

export const KO: Record<string, string> = { ...KO_BOT, ...KO_SETTINGS, ...KO_OPERATIONS, ...KO_BOTS, ...KO_TEMPLATES };
