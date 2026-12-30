import { mkdtemp, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { expect, it } from "vitest";
import { BotStore } from "../server/store";
import { Priorities } from "../server/proactivity";
import { priorityAction } from "../shared/proactivity";

const host = `import React from 'react';import{Text,Pressable}from'react-native';export {TextInput,ScrollView} from 'react-native';
export const Icon=()=>null, SettingsSwitch=({label,value,onValueChange,disabled})=>React.createElement(Pressable,{accessibilityRole:'button',disabled,onPress:()=>onValueChange(!value)},React.createElement(Text,{style:{color:'#2680bb'}},label+': '+value)),useToast=()=>({show:()=>{}}),copyText=async()=>{},openExternalUrl=()=>{},defineSettings=x=>x,defineRpc=x=>x,defineSubscription=x=>x;
export const useRpc=c=>async input=>window.fixture(input)`;
const main = `import React from 'react';import{createRoot}from'react-dom/client';import{QueryClient,QueryClientProvider}from'@tanstack/react-query';import{Today}from'./client/today';import{useStyles}from'./client/ui';const dark=location.search.includes('dark');const theme={colors:new Proxy({surface0:dark?'#151515':'#fff',surface1:dark?'#222':'#eee',surface2:dark?'#444':'#ddd',foreground:dark?'#fff':'#111',foregroundMuted:dark?'#ddd':'#555',accent:'#4488ee',border:'#888',statusDanger:'#ef5555'},{get:(o,k)=>o[k]||'#666'})};function App(){const styles=useStyles(theme,innerWidth<500);document.body.style.background=theme.colors.surface0;return <Today styles={styles}/>};createRoot(document.querySelector('main')).render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><App/></QueryClientProvider>)`;

it.skipIf(!process.env.PLAYWRIGHT_MODULE || !process.env.BOTWISE_UI_RUNTIME || !process.env.ESBUILD_MODULE)("saves, reopens, corrects and deletes a private priority through Inbox controls", { timeout: 45000 }, async () => {
  const root = resolve(__dirname, ".."), runtime = process.env.BOTWISE_UI_RUNTIME!;
  const result = await require(process.env.ESBUILD_MODULE!).build({stdin:{contents:main,resolveDir:root,loader:'tsx'},bundle:true,write:false,platform:'browser',jsx:'automatic',define:{'process.env.NODE_ENV':'"development"',__DEV__:'true',global:'globalThis'},plugins:[{name:'fixture',setup(b: any){b.onResolve({filter:/^(react|react-dom)(\/.*)?$|^react-native$/},(a: any)=>({path:require.resolve(a.path==='react-native'?'react-native-web':a.path,{paths:[runtime]})}));b.onResolve({filter:/^@getpaseo/},(a: any)=>({path:a.path,namespace:'host'}));b.onLoad({filter:/.*/,namespace:'host'},()=>({contents:host,resolveDir:root}));}}]});
  const folder = await mkdtemp(join(tmpdir(), "bw-today-"));
  const browser = await require(process.env.PLAYWRIGHT_MODULE!).chromium.launch();
  try {
    const bots = new BotStore(folder);
    const bot = await bots.save({ name: "Reporter", purpose: "Test", provider: "claude", model: "test", modeId: null, enabled: true });
    const page = await browser.newPage({ viewport: { width: 360, height: 820 } });
    page.setDefaultTimeout(4000);
    await page.exposeFunction("fixture", async (input: unknown) => {
      const service = new Priorities(new BotStore(folder));
      await service.apply(priorityAction.parse(input));
      return { available: true, bots: await service.settings(), rows: await service.rows() };
    });
    const open = async () => {
      await page.goto("about:blank");
      await page.setContent("<main></main>");
      await page.addScriptTag({ content: result.outputFiles[0].text });
    };
    const click = (name: string) => page.getByText(name, { exact: true }).click();
    await open();
    await click("Manage priorities");
    await click("Include this bot in Today: false");
    await page.getByLabel("Commitment", { exact: true }).fill("Send migration notes");
    await page.getByLabel("Deadline (UTC)").fill(new Date(Date.now()+3600000).toISOString().slice(0,16)+"Z");
    await click("Add commitment");
    await page.getByText("Private draft:", { exact:false }).waitFor();
    await open();
    await click("Edit");
    await page.getByLabel("Commitment", { exact: true }).fill("Send revised notes");
    await click("Save changes");
    await page.getByText("Send revised notes", { exact:true }).waitFor();
    await click("Edit");
    await click("Delete commitment");
    await page.getByText("No priorities due.", { exact:false }).waitFor();
    expect(await new Priorities(bots).rows()).toEqual([]);
    const service = new Priorities(bots);
    await service.apply({action:"settings",botId:bot.id,enabled:true,capture:true,semantic:true,slack:false});
    const text="The board expects my migration report by Friday";
    await service.capture(bot.id,"chat","turn",{type:"user_message",author:{accountId:"owner"},clientMessageId:"m",text},"m");
    await service.infer(bot.id,async()=>JSON.stringify({title:"Migration report",evidence:text,when:"Friday"}));
    await open();
    await click("Accept");
    await page.getByText("Edit",{exact:true}).waitFor();
    expect((await service.rows())[0].candidate).not.toBe(true);
  } finally { await browser.close(); await rm(folder, { recursive:true, force:true }); }
});
