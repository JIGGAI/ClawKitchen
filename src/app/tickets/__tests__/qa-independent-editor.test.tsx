// @vitest-environment jsdom
import {beforeEach,afterEach,it,expect,vi} from "vitest";
import {cleanup,render,screen,fireEvent,waitFor} from "@testing-library/react";
import TeamEditor from "@/app/teams/[teamId]/team-editor";
import {fetchJson} from "@/lib/fetch-json";
vi.mock("next/navigation",()=>({useRouter:()=>({push:vi.fn()})}));
vi.mock("@/components/ToastProvider",()=>({useToast:()=>({push:vi.fn()})}));
vi.mock("@/lib/fetch-json",()=>({fetchJson:vi.fn()}));
vi.mock("@/app/teams/[teamId]/team-editor/team-editor-data",()=>({loadTeamEditorInitial:vi.fn(async()=>{}),loadTeamFilesTab:vi.fn(async()=>{}),loadTeamCronTab:vi.fn(),loadTeamAgentsTab:vi.fn(),loadTeamSkillsTab:vi.fn(),handleAddAgentToTeam:vi.fn()}));
vi.mock("@/app/teams/[teamId]/team-editor/TeamFilesTab",()=>({TeamFilesTab:(p: import("react").ComponentProps<typeof import("@/app/teams/[teamId]/team-editor/TeamFilesTab").TeamFilesTab>)=><div><button onClick={()=>p.onLoadTeamFile("work/backlog/0001-task.md")}>Load A</button><button onClick={()=>p.onLoadTeamFile("work/backlog/0002-task.md")}>Load B</button><button disabled={p.saving} onClick={p.onSaveTeamFile}>Save</button><textarea aria-label="body" value={p.fileContent} onChange={e=>p.setFileContent(e.target.value)}/><span>{p.fileName}</span><span>{p.teamFileError}</span></div>}));
const revA="a".repeat(64),revB="b".repeat(64),revC="c".repeat(64);
let saves:Record<string,unknown>[];
beforeEach(()=>{saves=[];vi.mocked(fetchJson).mockReset(); vi.mocked(fetchJson).mockImplementation(async(url,options)=>{
 if(String(url).startsWith("/api/recipes/"))return {recipe:{content:"# fixture"}};
 if(options?.method==="PUT"){saves.push(JSON.parse(String(options.body)));return {ok:true,revision:revC};}
 return {ok:true,content:String(url).includes("0002")?"B":"A",revision:String(url).includes("0002")?revB:revA};
});});
afterEach(cleanup);
it("QA file editor binds CAS to loaded team/path, advances after save and resets on another team",async()=>{
 const ui=render(<TeamEditor teamId="main" initialTab="files"/>);
 fireEvent.click(screen.getByText("Load A"));await waitFor(()=>expect(screen.getByLabelText("body")).toHaveProperty("value","A"));
 fireEvent.change(screen.getByLabelText("body"),{target:{value:"A edited"}});fireEvent.click(screen.getByText("Save"));
 await waitFor(()=>expect(saves).toHaveLength(1));expect(saves[0]).toEqual({teamId:"main",name:"work/backlog/0001-task.md",content:"A edited",expectedRevision:revA});
 await waitFor(()=>expect(screen.getByText("Save")).toHaveProperty("disabled",false));fireEvent.click(screen.getByText("Save"));
 await waitFor(()=>expect(saves).toHaveLength(2));expect(saves[1].expectedRevision).toBe(revC);
 fireEvent.click(screen.getByText("Load B"));await waitFor(()=>expect(screen.getByLabelText("body")).toHaveProperty("value","B"));fireEvent.click(screen.getByText("Save"));
 await waitFor(()=>expect(saves).toHaveLength(3));expect(saves[2]).toMatchObject({name:"work/backlog/0002-task.md",expectedRevision:revB});
 ui.rerender(<TeamEditor teamId="other" initialTab="files"/>);fireEvent.click(screen.getByText("Save"));
 await waitFor(()=>expect(saves).toHaveLength(4));expect(saves[3]).toEqual({teamId:"other",name:"SOUL.md",content:""});
});
it("QA conflict leaves editor content intact and does not retry or promote revision",async()=>{
 render(<TeamEditor teamId="main" initialTab="files"/>);fireEvent.click(screen.getByText("Load A"));await waitFor(()=>expect(screen.getByLabelText("body")).toHaveProperty("value","A"));
 vi.mocked(fetchJson).mockImplementation(async(_url,options)=>{saves.push(JSON.parse(String(options?.body)));throw new Error("CONFLICT: reload before retry");});
 fireEvent.change(screen.getByLabelText("body"),{target:{value:"unsaved edit"}});fireEvent.click(screen.getByText("Save"));await screen.findByText("CONFLICT: reload before retry");
 expect(saves).toHaveLength(1);expect(saves[0].expectedRevision).toBe(revA);expect(screen.getByLabelText("body")).toHaveProperty("value","unsaved edit");
});
