import { unstable_noStore as noStore } from "next/cache";
import { loadChatAgents } from "@/lib/chat/agents";
import ChatClient, { type ChatAgent } from "./chat-client";

export const dynamic = "force-dynamic";
export const revalidate = 0;

function first(v: string | string[] | undefined): string {
  return String((Array.isArray(v) ? v[0] : v) ?? "").trim();
}

export default async function ChatPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  noStore();
  const sp = await searchParams;
  let agents: ChatAgent[];
  try {
    agents = await loadChatAgents();
  } catch {
    return (
      <div role="alert" className="mt-4 text-sm">
        <p>Agent discovery is temporarily unavailable. Your agents may still be configured.</p>
        <form action="/chat" method="get">
          <input type="hidden" name="agent" value={first(sp.agent)} />
          <input type="hidden" name="thread" value={first(sp.thread)} />
          <button type="submit" className="mt-2 underline">Retry agent discovery</button>
        </form>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ChatClient agents={agents} initialAgent={first(sp.agent)} initialThread={first(sp.thread)} />
    </div>
  );
}
