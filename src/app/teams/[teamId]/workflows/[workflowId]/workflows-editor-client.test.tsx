// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkflowFileV1 } from "@/lib/workflows/types";
import WorkflowsEditorClient from "./workflows-editor-client";

const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const key = "ck-wf-draft:fixture:remove-node";
const fixture = (): WorkflowFileV1 => ({
  schema: "clawkitchen.workflow.v1", id: "remove-node", name: "Removal fixture",
  nodes: [
    { id: "start", type: "start", name: "Start", x: 320, y: 100 },
    { id: "task", type: "llm", name: "Task", x: 540, y: 100, config: { prompt: "Keep this text" } },
    { id: "end", type: "end", name: "End", x: 760, y: 100 },
  ],
  edges: [
    { id: "incoming", from: "start", to: "task" },
    { id: "outgoing", from: "task", to: "end" },
    { id: "unrelated", from: "start", to: "end", label: "Keep me" },
  ],
});
let persisted: WorkflowFileV1;
let saves: WorkflowFileV1[];
const draftWorkflow = () => JSON.parse(sessionStorage.getItem(key)!) as WorkflowFileV1;
const mountEditor = (draft = true) => render(<WorkflowsEditorClient teamId="fixture" workflowId="remove-node" draft={draft} llmTaskEnabled />);
const canvasNode = (name: string) => screen.getAllByRole("button", { name }).find((el) => el.hasAttribute("data-wf-node"))!;
const inspector = () => screen.getByRole("region", { name: "Selected node" });

beforeEach(() => {
  persisted = fixture();
  saves = [];
  sessionStorage.clear();
  sessionStorage.setItem(key, JSON.stringify(persisted));
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith("/api/teams/workflows")) {
      if (init?.method === "POST") {
        persisted = JSON.parse(String(init.body)).workflow;
        saves.push(persisted);
        return Response.json({ ok: true });
      }
      return Response.json({ ok: true, workflow: persisted });
    }
    return Response.json({ ok: true, agents: [], bindings: [], models: [], jobs: [], runs: [], teams: [] });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("workflow node removal", () => {
  it("offers Remove node beside a directly added node and persists its removal in the draft", async () => {
    const view = mountEditor();
    await screen.findByText("remove-node.workflow.json");
    expect(screen.queryByRole("button", { name: /^Remove node:/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "+ LLM" }));
    fireEvent.click(screen.getByRole("region", { name: "Workflow canvas" }), { clientX: 650, clientY: 320 });
    const added = draftWorkflow().nodes.find((n) => n.id === "llm_1");
    expect(added).toBeDefined();
    const remove = within(inspector()).getByRole("button", { name: "Remove node: llm_1" });
    fireEvent.pointerDown(remove, { button: 0, clientX: 850, clientY: 320 });
    fireEvent.pointerUp(remove);
    fireEvent.click(remove);
    expect(draftWorkflow()).toEqual(fixture());
    expect(screen.queryByRole("region", { name: "Selected node" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Remove node:/ })).toBeNull();
    view.unmount();
    mountEditor();
    await screen.findByText("remove-node.workflow.json");
    expect(document.querySelectorAll("[data-wf-node]")).toHaveLength(3);
  });

  it("removes incoming/outgoing edges, clears selection, and saves/reloads the same graph", async () => {
    const view = mountEditor();
    await screen.findByText("remove-node.workflow.json");
    fireEvent.click(canvasNode("Task llm"));
    fireEvent.click(within(inspector()).getByRole("button", { name: "Remove node: Task" }));
    const expected = { ...fixture(), nodes: fixture().nodes.filter((n) => n.id !== "task"), edges: [fixture().edges[2]] };
    expect(draftWorkflow()).toEqual(expected);
    expect(document.querySelectorAll("[data-wf-node]")).toHaveLength(2);
    expect(document.querySelectorAll("svg line")).toHaveLength(1);
    expect(screen.queryByRole("region", { name: "Selected node" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saves).toEqual([expected]));
    await waitFor(() => expect(sessionStorage.getItem(key)).toBeNull());
    view.unmount();
    mountEditor(false);
    await screen.findByText("remove-node.workflow.json");
    expect(document.querySelectorAll("[data-wf-node]")).toHaveLength(2);
    expect(document.querySelectorAll("svg line")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Task llm" })).toBeNull();
  });

  it("cancels a pending connection from the removed node", async () => {
    mountEditor();
    await screen.findByText("remove-node.workflow.json");
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    fireEvent.click(canvasNode("Task llm"));
    expect(screen.getByText("Connecting from:")).toBeTruthy();
    fireEvent.click(within(inspector()).getByRole("button", { name: "Remove node: Task" }));
    expect(screen.queryByText("Connecting from:")).toBeNull();
    fireEvent.click(canvasNode("End end"));
    expect(draftWorkflow().edges).toEqual([fixture().edges[2]]);
  });

  it("does not place another node when Remove is clicked with an add tool active", async () => {
    mountEditor();
    await screen.findByText("remove-node.workflow.json");
    fireEvent.click(canvasNode("Task llm"));
    fireEvent.click(screen.getByRole("button", { name: "+ Delay" }));
    fireEvent.click(within(inspector()).getByRole("button", { name: "Remove node: Task" }));
    expect(draftWorkflow().nodes.map((n) => n.id)).toEqual(["start", "end"]);
  });

  it("uses the same removal action in the sidebar inspector", async () => {
    mountEditor();
    await screen.findByText("remove-node.workflow.json");
    fireEvent.click(canvasNode("Task llm"));
    const sidebar = screen.getByText("Node inspector").closest("details")!;
    fireEvent.click(within(sidebar).getByRole("button", { name: "Remove node: Task" }));
    expect(draftWorkflow().nodes.map((n) => n.id)).toEqual(["start", "end"]);
    expect(screen.queryByRole("region", { name: "Selected node" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("region", { name: "Workflow canvas" }));
  });

  it("disables removal while a save is in flight", async () => {
    mountEditor();
    await screen.findByText("remove-node.workflow.json");
    fireEvent.click(canvasNode("Task llm"));
    let finishSave!: (value: Response) => void;
    vi.mocked(fetch).mockImplementationOnce(() => new Promise<Response>((resolve) => { finishSave = resolve; }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    for (const button of screen.getAllByRole("button", { name: "Remove node: Task" })) {
      expect((button as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(button);
    }
    expect(draftWorkflow()).toEqual(fixture());
    await act(async () => { finishSave(Response.json({ ok: true })); });
    expect((within(inspector()).getByRole("button", { name: "Remove node: Task" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("disables removal during the existing run-start overlay", async () => {
    const workflow = fixture();
    workflow.nodes[1].config = { agentId: "fixture-worker" };
    workflow.meta = { skipCronCheck: true };
    sessionStorage.setItem(key, JSON.stringify(workflow));
    mountEditor();
    await screen.findByText("remove-node.workflow.json");
    fireEvent.click(canvasNode("Task llm Agent: worker"));
    let finishRun!: (value: Response) => void;
    vi.mocked(fetch).mockImplementationOnce(() => new Promise<Response>((resolve) => { finishRun = resolve; }));
    const run = screen.getByRole("button", { name: "+ Run now" });
    await waitFor(() => expect((run as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(run);
    expect(screen.getByText("Gathering your ingredients..")).toBeTruthy();
    const remove = within(inspector()).getByRole("button", { name: "Remove node: Task" });
    expect((remove as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(remove);
    expect(draftWorkflow()).toEqual(workflow);
    await act(async () => { finishRun(Response.json({ ok: false, error: "Fixture run stopped" })); });
    expect((remove as HTMLButtonElement).disabled).toBe(false);
  });

  it("does not expose removal for a selection removed through JSON editing", async () => {
    mountEditor();
    await screen.findByText("remove-node.workflow.json");
    fireEvent.click(canvasNode("Task llm"));
    fireEvent.click(screen.getByRole("button", { name: "JSON" }));
    const text = screen.getAllByRole("textbox").find((el) => (el as HTMLTextAreaElement).value.includes('"schema"'))!;
    fireEvent.change(text, { target: { value: JSON.stringify({ ...fixture(), nodes: [], edges: [] }) } });
    expect(screen.queryByRole("button", { name: /^Remove node:/ })).toBeNull();
  });

  it.each(["Start start", "End end"])("preserves existing permissive start/end semantics: %s", async (name) => {
    mountEditor();
    await screen.findByText("remove-node.workflow.json");
    fireEvent.click(canvasNode(name));
    fireEvent.click(within(inspector()).getByRole("button", { name: /^Remove node:/ }));
    expect(draftWorkflow().nodes).toHaveLength(2);
    expect(screen.getByText(/no (start|end) node found/)).toBeTruthy();
  });

  it("keeps text-editing Delete/Backspace non-destructive and supports keyboard selection", async () => {
    mountEditor();
    await screen.findByText("remove-node.workflow.json");
    const node = canvasNode("Task llm");
    fireEvent.keyDown(node, { key: "Enter" });
    fireEvent.click(within(inspector()).getByRole("button", { name: "Close" }));
    fireEvent.keyDown(node, { key: " " });
    const name = within(inspector()).getByRole("textbox", { name: "name" });
    const prompt = within(inspector()).getByRole("textbox", { name: /prompt/i });
    for (const target of [name, prompt]) {
      fireEvent.keyDown(target, { key: "Delete" });
      fireEvent.keyDown(target, { key: "Backspace" });
    }
    const editable = document.createElement("div");
    editable.contentEditable = "true";
    inspector().appendChild(editable);
    fireEvent.keyDown(editable, { key: "Delete" });
    expect(draftWorkflow()).toEqual(fixture());
  });
});
