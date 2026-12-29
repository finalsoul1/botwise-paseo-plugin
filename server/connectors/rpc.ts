import { ownerContext } from "../proactivity";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { slackPairRpc, connectorsAcknowledgeRpc, connectorsConnectRpc, connectorsDisconnectRpc, connectorsStatusRpc, slackManifestRpc, slackManifestUpdatedRpc } from "../../shared/connectors";
import { type Services, withConnection } from "../rpc";
import type { Connectors } from "./manager";
import { slackManifest } from "./slack";

export function registerConnectorRpcs(server: PluginServerContext, services: Services, connectors: () => Promise<Connectors>): void {
  const handle = withConnection(server, services.connect);
  handle(connectorsStatusRpc, async (_,context) => {
    const manager = await connectors();
    if (!ownerContext(context)) return { connections:await manager.status(),deliveries:[],inbox:[] };
    const state = await manager.deliveries();
    return { connections: await manager.status(), deliveries: state, inbox: await manager.inbox() };
  });
  handle(slackPairRpc, async (input,context) => {
    if (!ownerContext(context)) throw new Error("Use a verified owner session for Slack pairing.");
    return (await connectors()).pair(input);
  });
  handle(connectorsConnectRpc, async (input,context) => {
    if (input.kind === "slack") throw new Error("Use the Slack pairing code in plugin settings.");
    return { status: await (await connectors()).connectWith(input) };
  });
  handle(connectorsDisconnectRpc, async ({ kind },context) => {
    if (kind === "slack" && !ownerContext(context)) throw new Error("Use a verified owner session to disconnect Slack.");
    await (await connectors()).disconnect(kind);
    return { ok: true as const };
  });
  handle(connectorsAcknowledgeRpc, async (input,context) => {
    if (!ownerContext(context)) throw new Error("Only the verified owner may acknowledge deliveries.");
    await (await connectors()).acknowledge(input);
    return { ok: true as const };
  });
  handle(slackManifestUpdatedRpc, async () => {
    await (await connectors()).manifestUpdated();
    return { ok: true as const };
  });
  handle(slackManifestRpc, async () => ({ yaml: slackManifest(), createUrl: "https://api.slack.com/apps?new_app=1" }));
}
