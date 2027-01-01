import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import { createElement as h } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import type { ProjectActivityPage } from "../packages/module-projects/src/types.ts";
import type { ProjectsUiClient } from "../packages/module-projects/src/ui/types.ts";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
register("./support/projects-form-loader.mjs", import.meta.url);
const { ProjectRecentActivity } = await import("../packages/module-projects/src/ui/project-recent-activity.tsx");
const { ProjectsUiProvider } = await import("../packages/module-projects/src/ui/context.tsx");
const { defaultProjectsUiDictionary: dictionary } = await import("../packages/module-projects/src/ui/dictionary.ts");

function page(number: number, prefix = "entry"): ProjectActivityPage {
  const items = Array.from({ length: 50 }, (_, index) => ({
    id: `${prefix}-${(number - 1) * 50 + index}`, createdAt: "2026-01-01T00:00:00Z",
    actorProfileId: null, actorLabel: null, eventType: "task_updated", summary: "", payload: {},
  }));
  return { items, page: number, pageSize: 50, total: 150, totalPages: 3 };
}

async function mount(t: test.TestContext) {
  const requests: Array<{ projectId: string; page: number } & PromiseWithResolvers<ProjectActivityPage>> = [];
  const client: Pick<ProjectsUiClient, "queryProjectActivity"> = {
    queryProjectActivity(projectId, params) {
      assert.ok(params?.page);
      assert.equal(params.pageSize, 50);
      const request = { ...Promise.withResolvers<ProjectActivityPage>(), projectId, page: params.page };
      requests.push(request);
      return request.promise;
    },
  };
  const render = (projectId: string, total = 150) => h(ProjectsUiProvider, {
    client: client as ProjectsUiClient,
    children: h(ProjectRecentActivity, { projectId, total, activity: page(1, projectId).items.slice(0, total === 4 ? 4 : 3) }),
  });
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(render("one")); });
  t.after(async () => { await act(async () => tree.unmount()); });

  const sheet = () => tree.root.find((node) => String(node.type) === "Sheet");
  const buttons = (label: string) => tree.root.findAll((node) => String(node.type) === "Button" &&
    (node.props["aria-label"] === label || [node.props.children].flat().includes(label)));
  const click = (label: string) => act(async () => {
    const [target] = buttons(label);
    assert.ok(target, `missing button: ${label}`);
    assert.ok(!target.props.disabled);
    target.props.onClick();
  });
  return {
    requests,
    open: () => click(dictionary.detail.expandActivity),
    close: () => act(async () => { sheet().props.onOpenChange(false); }),
    update: (id: string, total?: number) => act(async () => tree.update(render(id, total))),
    canLoadMore: () => buttons(dictionary.detail.loadMoreActivity).length > 0,
    more: () => click(dictionary.detail.loadMoreActivity),
    retry: () => click(dictionary.actions.retry),
    succeed: (index: number, result = page(requests[index].page)) => act(async () => requests[index].resolve(result)),
    fail: (index: number) => act(async () => requests[index].reject(new Error("503"))),
    hasError: () => sheet().findAllByProps({ role: "alert" }).length > 0,
    busy: () => sheet().findByProps({ "aria-live": "polite" }).props["aria-busy"],
    ids: () => sheet().findAll((node) => node.props.showDetails === true).map((node) => node.props.item.id),
  };
}

test("retrying page three appends to both previous pages and preserves all 150 entries", async (t) => {
  const ui = await mount(t);
  await ui.open();
  await ui.succeed(0);
  await ui.more();
  await ui.succeed(1);
  await ui.more();
  await ui.fail(2);
  assert.ok(ui.hasError());
  assert.equal(ui.ids().length, 100);
  await ui.retry();
  assert.deepEqual(ui.requests.map((request) => request.page), [1, 2, 3, 3]);
  await ui.succeed(3);
  assert.deepEqual(ui.ids(), [1, 2, 3].flatMap((n) => page(n).items.map((item) => item.id)));
  assert.equal(ui.hasError(), false);
  assert.equal(ui.canLoadMore(), false);
});

test("retrying the first page replaces the preview, including after repeated failures", async (t) => {
  const ui = await mount(t);
  await ui.open();
  await ui.fail(0);
  assert.equal(ui.canLoadMore(), false, "cannot skip page one");
  await ui.retry();
  await ui.fail(1);
  await ui.retry();
  assert.deepEqual(ui.requests.map((request) => request.page), [1, 1, 1]);
  await ui.succeed(2);
  assert.deepEqual(ui.ids(), page(1).items.map((item) => item.id));
  assert.equal(ui.hasError(), false);
  assert.equal(ui.canLoadMore(), true);
});

test("reopening with a complete preview clears the error without another request", async (t) => {
  const ui = await mount(t);
  await ui.open();
  await ui.fail(0);
  await ui.close();
  await ui.update("one", 4);
  await ui.open();
  assert.equal(ui.requests.length, 1);
  assert.equal(ui.hasError(), false);
  assert.equal(ui.busy(), false);
  assert.deepEqual(ui.ids(), ["one-0", "one-1", "one-2", "one-3"]);
});

test("closing clears errors and a reopened sheet ignores stale successes and failures", async (t) => {
  const ui = await mount(t);
  await ui.open();
  await ui.fail(0);
  assert.ok(ui.hasError());
  await ui.close();
  assert.equal(ui.hasError(), false);
  await ui.open();
  await ui.close();
  await ui.open();
  await ui.close();
  await ui.open();
  await ui.fail(1);
  assert.equal(ui.busy(), true);
  assert.equal(ui.hasError(), false);
  await ui.succeed(3);
  await ui.succeed(2, page(1, "stale"));
  assert.deepEqual(ui.ids(), page(1).items.map((item) => item.id));
  assert.equal(ui.busy(), false);
});

test("an outstanding append cannot populate another project's sheet", async (t) => {
  const ui = await mount(t);
  await ui.open();
  await ui.succeed(0);
  await ui.more();
  await ui.update("two");
  await ui.open();
  assert.equal(ui.requests[2].projectId, "two");
  assert.equal(ui.requests[2].page, 1);
  await ui.succeed(2, page(1, "two"));
  await ui.succeed(1);
  assert.deepEqual(ui.ids(), page(1, "two").items.map((item) => item.id));
});
