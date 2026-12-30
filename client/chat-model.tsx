import { useRpc } from "@getpaseo/plugin/client";
import { SettingsSelect } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Text, View } from "react-native";
import { chatModelRpc } from "../shared/chat-model";
import { Button, errorText, type Styles } from "./ui";

export function ChatModel({agentId,botId,styles}:{agentId:string;botId:string;styles:Styles}) {
  const [open,setOpen]=useState(false);
  const [choice,choose]=useState("");
  const rpc=useRpc(chatModelRpc);
  const cache=useQueryClient();
  const queryKey=["bots","chat-model",botId,agentId];
  const query=useQuery({queryKey,queryFn:()=>rpc({action:"list",agentId,botId}),enabled:open,retry:false,gcTime:0});
  const data=query.data;
  const change=useMutation({mutationFn:async(action:"arm"|"switch"|"clear")=>{
    if (!data) throw new Error("Reload the model list.");
    return rpc({action,agentId,botId,expected:data.model,provider:data.provider,model:action==="clear" ? data.backup! : choice});
  },onSuccess:value=>{cache.setQueryData(queryKey,value);choose("");},retry:false});
  const models=data?.options.filter(row=>row.id!==data.model) ?? [];
  const disabled=change.isPending || query.isFetching || !models.some(row=>row.id===choice);
  return <View style={{gap:8}}>
    <View style={styles.row}><Button kind="quiet" size="small" styles={styles} label={open ? "Close model settings" : "Chat model"} onPress={()=>setOpen(!open)} /></View>
    {open ? <>
      {query.isPending ? <Text style={styles.small}>Checking available models…</Text> : null}
      {query.error || change.error ? <Text accessibilityRole="alert" style={styles.danger}>{errorText(query.error ?? change.error)}</Text> : null}
      {data && !query.error ? <>
        <Text style={styles.body}>Current: {data.provider} · {data.model ?? "Default"}</Text>
        {data.backup ? <View style={styles.row}><Text style={styles.small}>Backup: {data.backup}</Text><Button styles={styles} label="Clear backup" disabled={change.isPending} onPress={()=>change.mutate("clear")} /></View> : null}
        {models.length ? <>
          <SettingsSelect label="Model for this chat" options={[{label:"Choose model",value:""},...models.map(row=>({value:row.id,label:row.label}))]} value={choice} onValueChange={choose} />
          <Text style={styles.small}>Switch now or switch once after a rate limit. Your next message uses the new model. Failed prompts are not resent.</Text>
          <View style={styles.row}><Button styles={styles} label="Switch now" disabled={disabled} onPress={()=>change.mutate("switch")} /><Button styles={styles} label="Use as backup" disabled={disabled} onPress={()=>change.mutate("arm")} /></View>
        </> : <Text style={styles.small}>No other model is available from this provider.</Text>}
      </> : null}
    </> : null}
  </View>;
}
