import assert from "node:assert/strict";
import React from "react";
import { act, create } from "react-test-renderer";
import { ProjectsUiProvider } from "../../packages/module-projects/src/ui/context.tsx";
import { ProjectBoardKanban } from "../../packages/module-projects/src/ui/project-board-kanban.tsx";
import { ProjectDetailDataProvider, useProjectDetailActions, useProjectDetailData } from "../../packages/module-projects/src/ui/project-detail-data-provider.tsx";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.window = { addEventListener() {}, removeEventListener() {}, dispatchEvent() {} };
globalThis.Node = class {};

// Cards read a task's description on every render, so counting reads counts card renders.
let cardReads = 0;
function makeTask(id, status, extra = {}) {
  const task = { id, projectId: "project", milestoneId: null, kind: "internal", title: `Title ${id}`, status, priority: "medium", assigneeProfileId: null, assigneeLabel: null, startDate: null, dueDate: null, position: 1, blockedReason: null, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z", ...extra };
  Object.defineProperty(task, "description", { enumerable: true, get() { cardReads += 1; return `Description ${id}`; } });
  return task;
}

async function mount({ canManageItems = true } = {}) {
  const requests = [];
  globalThis.projectsFormMessages = [];
  const call = (kind) => (projectId, taskId, input) => new Promise((resolve, reject) => { requests.push({ kind, taskId, input, resolve, reject }); });
  const client = { updateTask: call("update"), deleteTask: call("delete") };
  const initialData = { project: { id: "project" }, members: [], milestones: [], links: [], activity: [], tasks: [makeTask("a", "todo"), makeTask("b", "todo", { position: 2 }), makeTask("c", "in_progress"), makeTask("d", "done")] };
  const live = {};
  function Probe() { live.data = useProjectDetailData(); live.replace = useProjectDetailActions().replaceDashboard; return null; }
  let tree;
  await act(async () => { tree = create(React.createElement(ProjectsUiProvider, { client }, React.createElement(ProjectDetailDataProvider, { initialData }, React.createElement(Probe), React.createElement(ProjectBoardKanban, { canManageItems })))); });
  const { root } = tree;
  const text = (node) => typeof node === "string" ? node : node.children.map(text).join("");
  const card = (id) => root.findAll((node) => node.type === "button" && node.props["data-status"] && text(node).includes(`Title ${id}`))[0];
  const button = (label) => root.findAll((node) => ["Button", "AlertDialogAction"].includes(node.type) && text(node).includes(label))[0];
  const column = (index) => root.findAllByType("article")[index];
  const field = (id) => root.findAll((node) => node.props.id === id && typeof node.props.onChange === "function")[0];
  const reason = () => root.findAll((node) => node.type === "Input" && !node.props.id)[0];
  const type = (node, value) => act(async () => node().props.onChange({ target: { value } }));
  const drag = async (id, index) => {
    await act(async () => card(id).props.onDragStart({ dataTransfer: { setData() {} } }));
    await act(async () => column(index).props.onDragEnter());
    await act(async () => column(index).props.onDrop({ preventDefault() {} }));
    await act(async () => card(id)?.props.onDragEnd());
  };
  return {
    requests, live, card, field, reason, type, drag, column, button,
    open: (id) => act(async () => card(id).props.onClick()),
    edit: () => act(async () => root.findAll((node) => node.type === "Button" && node.props.type === "button" && node.props.className === "w-full")[0].props.onClick()),
    submit: () => act(async () => { void root.findByType("form").props.onSubmit({ preventDefault() {} }); }),
    settle: (action) => act(async () => action()),
    sheet: () => root.findByType("Sheet").props,
    blockedDialog: () => root.findAllByType("AlertDialog")[1].props,
    statusOf: (id) => card(id).props["data-status"],
    canSave: () => !root.findAll((node) => node.type === "Button" && node.props.type === "submit")[0].props.disabled,
    unmount: () => act(async () => tree.unmount()),
  };
}

{
  const ui = await mount();
  await ui.open("a"); await ui.edit();
  cardReads = 0;
  await ui.type(() => ui.field("board-task-title"), "Draft title");
  assert.equal(cardReads, 0, "typing in the task form does not re-render any card");
  assert.equal(ui.canSave(), true);

  const refreshed = { ...ui.live.data, tasks: ui.live.data.tasks.map((task) => task.id === "a" ? makeTask("a", "todo", { title: "Title a from the server" }) : task) };
  await ui.settle(() => ui.live.replace(refreshed));
  assert.equal(ui.field("board-task-title").props.value, "Draft title", "a background refresh keeps the draft");

  await ui.submit();
  assert.equal(ui.requests[0].input.title, "Draft title");
  await ui.settle(() => ui.requests[0].reject(new Error("connection lost")));
  assert.deepEqual(globalThis.projectsFormMessages, ["connection lost"]);
  assert.equal(ui.field("board-task-title").props.value, "Draft title", "a failed save keeps the draft");
  assert.equal(ui.canSave(), true, "a failed save can be retried");

  await ui.settle(() => ui.sheet().onOpenChange(false));
  await ui.open("b"); await ui.edit();
  assert.equal(ui.field("board-task-title").props.value, "Title b", "another task starts from its own values");
  assert.equal(ui.canSave(), false, "another task starts clean");
  await ui.settle(() => ui.live.replace({ ...ui.live.data, tasks: ui.live.data.tasks.filter((task) => task.id !== "b") }));
  assert.equal(ui.sheet().open, false, "the sheet closes when its task disappears");
  await ui.unmount();
}

{
  const ui = await mount();
  await act(async () => ui.card("a").props.onDragStart({ dataTransfer: { setData() {} } }));
  cardReads = 0;
  await act(async () => ui.column(1).props.onDragEnter());
  assert.match(ui.column(1).props.className, /ring-2/);
  assert.equal(cardReads, 0, "changing the drop column does not re-render any card");
  await ui.open("b");
  assert.equal(ui.sheet().open, false, "a card does not open while another is dragged");
  await act(async () => ui.card("a").props.onDragEnd());
  await ui.open("b");
  assert.equal(ui.sheet().open, true, "cards open again once the drag ends");
  await ui.unmount();
}

{
  const ui = await mount();
  await ui.drag("a", 1);
  assert.equal(ui.statusOf("a"), "in_progress", "moves are optimistic");
  assert.equal(ui.card("a").props.draggable, false);
  await ui.settle(() => ui.requests[0].reject(new Error("connection lost")));
  assert.equal(ui.statusOf("a"), "todo", "a failed move rolls back");
  assert.equal(ui.card("a").props.draggable, true);

  await ui.drag("a", 2);
  assert.equal(ui.blockedDialog().open, true);
  cardReads = 0;
  await ui.type(ui.reason, "Waiting on A");
  assert.equal(cardReads, 0, "typing a blocked reason does not re-render any card");
  await ui.settle(() => ui.blockedDialog().onOpenChange(false));
  assert.equal(ui.requests.length, 1, "cancelling does not move the task");
  await ui.drag("b", 2);
  assert.equal(ui.reason().props.value, "", "the cancelled reason does not leak into the next task");
  await ui.type(ui.reason, "  Waiting on B ");
  await ui.settle(() => ui.button("Confirmar bloqueio").props.onClick());
  assert.equal(ui.requests[1].taskId, "b");
  assert.equal(ui.requests[1].input.blockedReason, "Waiting on B");
  assert.equal(ui.statusOf("b"), "blocked");
  await ui.unmount();
}

{
  const ui = await mount({ canManageItems: false });
  assert.equal(ui.card("a").props.draggable, false);
  await ui.open("a");
  assert.equal(ui.sheet().open, true);
  assert.equal(ui.button("Editar"), undefined, "read-only viewers cannot edit");
  await ui.unmount();
}
