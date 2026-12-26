"use client";
import { TaskRecipientTags, TaskRecipientFilter, hasMixedTaskRecipients, matchesTaskRecipient, type TaskRecipientFilterValue } from "./shared/task-recipient-tags";
import { TaskRecipientSelector } from "./task-recipient-fields";

import { toIsoDate, parseIsoDate } from "./project-detail-create-sheets/date-utils";

import { StyledSelect } from "@brightweblabs/ui";

import { memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type FormEvent, type Ref } from "react";
import { format } from "date-fns";
import { CalendarIcon, ListChecks, PencilLine, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Sheet,
  SheetContent,
  SheetFooter,
  TooltipProvider,
} from "@brightweblabs/ui";
import { ProjectCalendar as Calendar } from "./shared/project-calendar";
import type { TaskStatus } from "../contracts";
import type { ProjectTask } from "../types";
import { useProjectsUiClient, useProjectsUiDictionary } from "./context";
import { sheetBodyClassName, sheetFooterClassName, sheetShellClassName } from "./constants";
import { AppSheetHeader } from "./shared/app-sheet";
import { SheetSection } from "./shared/app-sheet";
import { sheetAccentTextareaClassName, sheetEditControlClassName, sheetFieldLabelClassName } from "./shared/sheet-section";
import { TaskAssigneeMeta, TaskDueMeta, TaskMilestoneMeta, TaskPriorityTag, TaskStatusTag } from "./shared/task-tags";
import { useProjectDetailActions, useProjectDetailData } from "./project-detail-data-provider";
import { useProjectBoardMilestoneEvents } from "./hooks/use-project-board-milestone-events";
import { cn } from "./utils";
import { isProjectDatePast } from "./shared/formatters";
import { useProjectsNow } from "./shared/use-projects-now";
import { openClientTaskPanel, usePresentedProjectTasks, MemberTaskLoadStatus } from "./client-tasks/staff-client-tasks";

type ProjectBoardKanbanProps = {
  canManageItems: boolean;
  canUpdateAssignedTasks?: boolean;
  viewerProfileId?: string;
};
type SheetMode = "view" | "edit";
type TaskFormState = {
  title: string;
  description: string;
  status: TaskStatus;
  priority: ProjectTask["priority"];
  milestoneId: string;
  assigneeProfileId: string;
  startDate: string;
  dueDate: string;
  blockedReason: string;
};
type MilestoneFilterValue = "all" | "__none__" | string;
type PendingBlockedMove = { taskId: string; nextStatus: TaskStatus };
type TaskSheetHandle = { openTask: (task: ProjectTask) => void };
type BlockedMoveDialogHandle = { requestReason: (move: PendingBlockedMove, initialReason: string) => void };

const sheetViewValueClassName = "mt-1.5 text-body text-foreground";

const columnStyles: Record<TaskStatus, { surfaceClassName: string; headingClassName: string; dotClassName: string }> = {
  todo: {
    surfaceClassName: "border-[color:var(--border)] bg-[color:var(--project-board-todo-surface)]",
    headingClassName: "text-[color:var(--muted-foreground)]",
    dotClassName: "bg-foreground/30",
  },
  in_progress: {
    surfaceClassName: "border-[color:var(--project-board-progress-border)] bg-[color:var(--project-board-progress-surface)]",
    headingClassName: "text-[color:var(--semantic-info-strong)]",
    dotClassName: "bg-[color:var(--semantic-info)]",
  },
  blocked: {
    surfaceClassName: "border-[color:var(--project-board-blocked-border)] bg-[color:var(--project-board-blocked-surface)]",
    headingClassName: "text-[color:var(--project-risk-overdue-strong)]",
    dotClassName: "bg-[color:var(--project-risk-overdue)]",
  },
  done: {
    surfaceClassName: "border-[color:var(--project-board-done-border)] bg-[color:var(--project-board-done-surface)]",
    headingClassName: "text-[color:var(--project-state-completed-strong)]",
    dotClassName: "bg-[color:var(--project-state-completed)]",
  },
};

const columnKeys = ["todo", "in_progress", "blocked", "done"] as const;

function canUpdateBoardTask(task: ProjectTask | null | undefined, { canManageItems, canUpdateAssignedTasks, viewerProfileId }: ProjectBoardKanbanProps) {
  return Boolean(
    task
    && task.kind !== "client"
    && (canManageItems || (
      canUpdateAssignedTasks
      && viewerProfileId
      && task.assigneeProfileId === viewerProfileId
    )),
  );
}

function isTaskOverdue(task: ProjectTask, now: Date | null) {
  if (!task.dueDate || task.status === "done") return false;
  return isProjectDatePast(task.dueDate, now);
}

function normalizeTaskForm(form: TaskFormState) {
  return { ...form, title: form.title.trim(), description: form.description.trim(), blockedReason: form.blockedReason.trim() };
}

type BoardTaskCardProps = {
  task: ProjectTask;
  milestoneTitle: string | null;
  canUpdate: boolean;
  isMoving: boolean;
  isOverdue: boolean;
  dragHint: string;
  onOpen: (task: ProjectTask) => void;
  onDragTaskChange: (taskId: string | null) => void;
  onDropTargetChange: (status: TaskStatus | null) => void;
};

// Memoised so that dragging across columns does not re-render every card.
const BoardTaskCard = memo(function BoardTaskCard({ task, milestoneTitle, canUpdate, isMoving, isOverdue, dragHint, onOpen, onDragTaskChange, onDropTargetChange }: BoardTaskCardProps) {
  return (
    <button
      type="button"
      draggable={canUpdate && !isMoving}
      title={canUpdate ? dragHint : task.title}
      onDragStart={(event) => { onDragTaskChange(task.id); event.dataTransfer.setData("text/plain", task.id); event.dataTransfer.effectAllowed = "move"; }}
      onDragEnd={() => { onDropTargetChange(null); onDragTaskChange(null); }}
      onClick={() => onOpen(task)}
      className={cn("w-full rounded-[var(--radius-card)] border border-[color:var(--border)] bg-[color:var(--card)] p-2.5 text-left shadow-[var(--project-board-card-shadow)] transition hover:border-[color:var(--project-board-card-hover-border)] hover:shadow-[var(--project-board-card-hover-shadow)]", isMoving ? "cursor-wait opacity-70" : canUpdate ? "cursor-grab active:cursor-grabbing" : "cursor-pointer")}
      data-status={task.status}
    >
      <div className="flex items-start justify-between gap-2"><p className="text-body text-foreground min-w-0 flex-1 font-semibold leading-snug line-clamp-2" title={task.title}>{task.title}</p>{task.kind !== "client" ? <TaskPriorityTag task={task} /> : null}</div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5"><TaskRecipientTags task={task} /></div>
      {task.description?.trim() ? <p className="text-meta text-muted-foreground mt-1 line-clamp-2 text-[color:var(--muted-foreground)]" title={task.description}>{task.description}</p> : null}
      <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1"><TaskDueMeta dueDate={task.dueDate} isOverdue={isOverdue} /><TaskMilestoneMeta title={milestoneTitle} /></div>
      <div className="mt-1.5"><TaskAssigneeMeta label={task.assigneeLabel} /></div>
      {task.status === "blocked" && task.blockedReason ? <p className="text-micro text-muted-foreground mt-2 line-clamp-2 rounded-md border border-[color:var(--project-board-reason-border)] bg-[color:var(--project-board-reason-surface)] px-1.5 py-1 text-[color:var(--project-risk-overdue-strong)]" title={task.blockedReason}>{task.blockedReason}</p> : null}
    </button>
  );
});

export function ProjectBoardKanban({ canManageItems, canUpdateAssignedTasks = false, viewerProfileId }: ProjectBoardKanbanProps) {
  const dictionary = useProjectsUiDictionary();
  const now = useProjectsNow();
  const client = useProjectsUiClient();
  const data = useProjectDetailData();
  const { replaceDashboard } = useProjectDetailActions();
  const { project, tasks: storedTasks, milestones } = data;
  const tasks = usePresentedProjectTasks(storedTasks);
  const [recipientFilter, setRecipientFilter] = useState<TaskRecipientFilterValue>("all");
  const effectiveRecipientFilter = hasMixedTaskRecipients(tasks) ? recipientFilter : "all";
  const [milestoneFilter, setMilestoneFilter] = useState<MilestoneFilterValue>("all");
  const [dragTaskId, setDragTaskId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<TaskStatus | null>(null);
  const [movingTaskId, setMovingTaskId] = useState<string | null>(null);
  const taskSheetRef = useRef<TaskSheetHandle>(null);
  const blockedMoveDialogRef = useRef<BlockedMoveDialogHandle>(null);

  const milestoneById = useMemo(() => new Map(milestones.map((milestone) => [milestone.id, milestone])), [milestones]);
  const filteredTasks = useMemo(() => tasks.filter((task) => matchesTaskRecipient(task, effectiveRecipientFilter) && (milestoneFilter === "all" ? true : milestoneFilter === "__none__" ? !task.milestoneId : task.milestoneId === milestoneFilter)), [milestoneFilter, effectiveRecipientFilter, tasks]);
  const columns = columnKeys.map((key) => ({ key, label: dictionary.board.columns[key], ...columnStyles[key] }));
  const canUpdateTask = (task: ProjectTask | null | undefined) => canUpdateBoardTask(task, { canManageItems, canUpdateAssignedTasks, viewerProfileId });

  const openCard = useCallback((task: ProjectTask) => { if (!dragTaskId) taskSheetRef.current?.openTask(task); }, [dragTaskId]);

  useProjectBoardMilestoneEvents({ milestones, milestoneFilter, onSetMilestoneFilter: setMilestoneFilter });

  async function performMoveTask(taskId: string, nextStatus: TaskStatus, blockedReason?: string) {
    const originalTask = tasks.find((task) => task.id === taskId);
    if (!originalTask || originalTask.status === nextStatus || movingTaskId || !canUpdateTask(originalTask)) return;
    const nextPosition = tasks.reduce((highest, task) => task.id === taskId || task.status !== nextStatus ? highest : Math.max(highest, task.position), 0) + 1;
    const previousDashboard = data;
    replaceDashboard({ ...data, tasks: tasks.map((task) => task.id === taskId ? { ...task, status: nextStatus, position: nextPosition, blockedReason: nextStatus === "blocked" ? blockedReason ?? task.blockedReason : task.blockedReason } : task) });
    setMovingTaskId(taskId);
    try {
      replaceDashboard(await client.updateTask(project.id, taskId, { status: nextStatus, position: nextPosition, blockedReason: blockedReason ?? null }));
    } catch (error) {
      replaceDashboard(previousDashboard);
      toast.error(error instanceof Error ? error.message : dictionary.board.moveFallbackError);
    } finally {
      setMovingTaskId(null);
      setDragTaskId(null);
    }
  }

  async function moveTaskToStatus(nextStatus: TaskStatus) {
    if (!dragTaskId) return;
    const task = tasks.find((item) => item.id === dragTaskId);
    if (!task || task.status === nextStatus) return;
    if (nextStatus === "blocked") {
      blockedMoveDialogRef.current?.requestReason({ taskId: task.id, nextStatus }, task.blockedReason ?? "");
      setDropTarget(null);
      setDragTaskId(null);
      return;
    }
    await performMoveTask(task.id, nextStatus);
  }

  return (
    <TooltipProvider>
      <>
        <TaskRecipientFilter tasks={tasks} value={effectiveRecipientFilter} onChange={setRecipientFilter} />
        <MemberTaskLoadStatus />
        <section className="dashboard-reveal grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {columns.map((column) => {
            const columnTasks = filteredTasks.filter((task) => task.status === column.key).sort((a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt));
            return (
              <article
                key={column.key}
                className={cn("flex flex-col rounded-[var(--radius-panel)] border p-3 transition", column.surfaceClassName, dropTarget === column.key && "ring-2 ring-[color:var(--project-board-drop-ring)] ring-offset-2 ring-offset-transparent")}
                onDragOver={(event) => { if (dragTaskId && canUpdateTask(tasks.find((task) => task.id === dragTaskId))) { event.preventDefault(); event.dataTransfer.dropEffect = "move"; } }}
                onDragEnter={() => { if (dragTaskId && canUpdateTask(tasks.find((task) => task.id === dragTaskId))) setDropTarget(column.key); }}
                onDragLeave={(event) => { const nextTarget = event.relatedTarget; if (!(nextTarget instanceof Node && event.currentTarget.contains(nextTarget))) setDropTarget((current) => current === column.key ? null : current); }}
                onDrop={(event) => { event.preventDefault(); setDropTarget(null); void moveTaskToStatus(column.key); }}
              >
                <div className="mb-3 flex items-center justify-between px-1">
                  <div className="flex items-center gap-2"><span className={cn("size-2 shrink-0 rounded-full", column.dotClassName)} /><h2 className={cn("text-label font-semibold", column.headingClassName)}>{column.label}</h2></div>
                  <span className="text-data inline-flex min-w-[1.5rem] items-center justify-center rounded-full border border-[color:var(--border)] bg-[color:var(--card)] px-1.5 text-meta font-semibold leading-none text-[color:var(--muted-foreground)]">{columnTasks.length}</span>
                </div>
                <div className="flex flex-col gap-2">
                  {columnTasks.length === 0 ? <p className="text-micro text-muted-foreground px-1 py-6 text-center text-foreground/35">{dictionary.board.noTasks}</p> : null}
                  {columnTasks.map((task) => (
                    <BoardTaskCard
                      key={task.id}
                      task={task}
                      milestoneTitle={(task.milestoneId ? milestoneById.get(task.milestoneId)?.title : null) ?? null}
                      canUpdate={canUpdateTask(task)}
                      isMoving={movingTaskId === task.id}
                      isOverdue={isTaskOverdue(task, now)}
                      dragHint={dictionary.board.openAndDragHint}
                      onOpen={openCard}
                      onDragTaskChange={setDragTaskId}
                      onDropTargetChange={setDropTarget}
                    />
                  ))}
                </div>
              </article>
            );
          })}
        </section>

        <ProjectBoardTaskSheet ref={taskSheetRef} tasks={tasks} canManageItems={canManageItems} canUpdateAssignedTasks={canUpdateAssignedTasks} viewerProfileId={viewerProfileId} />
        <BlockedMoveDialog ref={blockedMoveDialogRef} onConfirm={(move, reason) => void performMoveTask(move.taskId, move.nextStatus, reason)} />
      </>
    </TooltipProvider>
  );
}

// Owns the open task and its form, so typing re-renders this sheet and not every card on the board.
function ProjectBoardTaskSheet({ ref, tasks, ...access }: ProjectBoardKanbanProps & { ref: Ref<TaskSheetHandle>; tasks: ProjectTask[] }) {
  const { canManageItems } = access;
  const dictionary = useProjectsUiDictionary();
  const client = useProjectsUiClient();
  const { project, milestones, members } = useProjectDetailData();
  const { replaceDashboard } = useProjectDetailActions();
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [taskMode, setTaskMode] = useState<SheetMode>("view");
  const [taskEditBaseline, setTaskEditBaseline] = useState<TaskFormState | null>(null);
  const [isSavingTask, setIsSavingTask] = useState(false);
  const [isDeletingTask, setIsDeletingTask] = useState(false);
  const [isTaskDeleteDialogOpen, setTaskDeleteDialogOpen] = useState(false);
  const [taskTitle, setTaskTitle] = useState("");
  const [taskDescription, setTaskDescription] = useState("");
  const [taskStatus, setTaskStatus] = useState<TaskStatus>("todo");
  const [taskPriority, setTaskPriority] = useState<ProjectTask["priority"]>("medium");
  const [taskMilestoneId, setTaskMilestoneId] = useState("");
  const [taskAssigneeProfileId, setTaskAssigneeProfileId] = useState("");
  const [taskStartDate, setTaskStartDate] = useState("");
  const [taskDueDate, setTaskDueDate] = useState("");
  const [taskBlockedReason, setTaskBlockedReason] = useState("");

  const selectedTask = useMemo(() => tasks.find((task) => task.id === selectedTaskId) ?? null, [selectedTaskId, tasks]);
  const taskStartDateValue = useMemo(() => parseIsoDate(taskStartDate), [taskStartDate]);
  const taskDueDateValue = useMemo(() => parseIsoDate(taskDueDate), [taskDueDate]);
  const assignableMembers = useMemo(
    () => members.filter((member) => member.role === "owner" || member.role === "contributor"),
    [members],
  );
  const canUpdateTask = canUpdateBoardTask(selectedTask, access);

  useEffect(() => {
    if (!selectedTaskId) return;
    if (!selectedTask) {
      setSelectedTaskId(null);
      setTaskMode("view");
      setTaskEditBaseline(null);
      setTaskDeleteDialogOpen(false);
      return;
    }
    if (taskMode === "view") {
      setTaskTitle(selectedTask.title);
      setTaskDescription(selectedTask.description ?? "");
      setTaskStatus(selectedTask.status);
      setTaskPriority(selectedTask.priority);
      setTaskMilestoneId(selectedTask.milestoneId ?? "");
      setTaskAssigneeProfileId(selectedTask.assigneeProfileId ?? "");
      setTaskStartDate(selectedTask.startDate ?? "");
      setTaskDueDate(selectedTask.dueDate ?? "");
      setTaskBlockedReason(selectedTask.blockedReason ?? "");
    }
  }, [selectedTask, selectedTaskId, taskMode]);

  useEffect(() => {
    if (taskStatus !== "blocked") setTaskBlockedReason("");
  }, [taskStatus]);

  const isTaskEditDirty = useMemo(() => {
    if (taskMode !== "edit" || !taskEditBaseline) return false;
    return JSON.stringify(normalizeTaskForm({ title: taskTitle, description: taskDescription, status: taskStatus, priority: taskPriority, milestoneId: taskMilestoneId, assigneeProfileId: taskAssigneeProfileId, startDate: taskStartDate, dueDate: taskDueDate, blockedReason: taskBlockedReason })) !== JSON.stringify(normalizeTaskForm(taskEditBaseline));
  }, [taskAssigneeProfileId, taskBlockedReason, taskDescription, taskDueDate, taskEditBaseline, taskMilestoneId, taskMode, taskPriority, taskStartDate, taskStatus, taskTitle]);

  function openTaskSheet(task: ProjectTask) {
    if (task.kind === "client") { openClientTaskPanel(project.id, task.id); return; }
    setSelectedTaskId(task.id);
    setTaskMode("view");
    setTaskEditBaseline(null);
    setTaskDeleteDialogOpen(false);
    setTaskTitle(task.title);
    setTaskDescription(task.description ?? "");
    setTaskStatus(task.status);
    setTaskPriority(task.priority);
    setTaskMilestoneId(task.milestoneId ?? "");
    setTaskAssigneeProfileId(task.assigneeProfileId ?? "");
    setTaskStartDate(task.startDate ?? "");
    setTaskDueDate(task.dueDate ?? "");
    setTaskBlockedReason(task.blockedReason ?? "");
  }

  useImperativeHandle(ref, () => ({ openTask: openTaskSheet }));

  function closeTaskSheet() {
    setSelectedTaskId(null);
    setTaskMode("view");
    setTaskEditBaseline(null);
    setTaskDeleteDialogOpen(false);
  }

  async function submitTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedTask || taskMode !== "edit" || !canUpdateTask || isSavingTask || !taskTitle.trim() || !isTaskEditDirty) return;
    if (taskStatus === "blocked" && !taskBlockedReason.trim()) {
      toast.error(dictionary.board.blockedReasonRequired);
      return;
    }
    if (taskStartDate && taskDueDate && taskDueDate < taskStartDate) {
      toast.error(dictionary.board.invalidDateRange);
      return;
    }
    setIsSavingTask(true);
    try {
      replaceDashboard(await client.updateTask(project.id, selectedTask.id, canManageItems ? {
        title: taskTitle.trim(),
        description: taskDescription.trim() || null,
        status: taskStatus,
        priority: taskPriority,
        milestoneId: taskMilestoneId || null,
        assigneeProfileId: taskAssigneeProfileId || null,
        startDate: taskStartDate || null,
        dueDate: taskDueDate || null,
        blockedReason: taskStatus === "blocked" ? taskBlockedReason.trim() : null,
      } : {
        status: taskStatus,
        blockedReason: taskStatus === "blocked" ? taskBlockedReason.trim() : null,
      }));
      setTaskMode("view");
      setTaskEditBaseline(null);
      toast.success(dictionary.board.updated);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : dictionary.board.updateFallbackError);
    } finally {
      setIsSavingTask(false);
    }
  }

  async function deleteTask() {
    if (!selectedTask || !canManageItems || isDeletingTask) return;
    setIsDeletingTask(true);
    try {
      replaceDashboard(await client.deleteTask(project.id, selectedTask.id));
      toast.success(dictionary.board.deleted);
      closeTaskSheet();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : dictionary.board.deleteFallbackError);
    } finally {
      setIsDeletingTask(false);
    }
  }

  return (
    <>
      <Sheet open={Boolean(selectedTask)} onOpenChange={(next) => { if (!next) closeTaskSheet(); }}>
        <SheetContent className={sheetShellClassName}>
          <AppSheetHeader icon={ListChecks} editing={taskMode === "edit"} eyebrow={taskMode === "view" ? dictionary.board.viewEyebrow : dictionary.board.editEyebrow} title={<>{taskMode === "view" ? taskTitle.trim() || dictionary.board.task : dictionary.forms.editTask}</>} description={<>{taskMode === "view" ? selectedTask?.createdAt ? dictionary.board.createdAt(format(new Date(selectedTask.createdAt), "dd/MM/yyyy")) : dictionary.board.task : dictionary.board.editDescription}</>} />
          <form onSubmit={submitTask} className="flex min-h-0 flex-1 flex-col">
            <div className={`${sheetBodyClassName} space-y-4`}>
              <SheetSection title={dictionary.board.contentSection} editing={taskMode === "edit" && canManageItems} bodyClassName="space-y-3 px-4 py-3">
                {taskMode === "edit" && canManageItems ? <div><label className={sheetFieldLabelClassName} htmlFor="board-task-title">{dictionary.forms.title}</label><Input id="board-task-title" value={taskTitle} onChange={(event) => setTaskTitle(event.target.value)} required className={cn(sheetEditControlClassName, "mt-1.5")} /></div> : null}
                <div><label className={sheetFieldLabelClassName} htmlFor="board-task-description">{dictionary.board.optionalDescription}</label>{taskMode === "view" || !canManageItems ? <p className={cn(sheetViewValueClassName, "whitespace-pre-wrap")}>{taskDescription.trim() || dictionary.board.noDescription}</p> : <textarea id="board-task-description" value={taskDescription} onChange={(event) => setTaskDescription(event.target.value)} rows={3} className={cn(sheetAccentTextareaClassName, "mt-1.5 min-h-[72px]")} />}</div>
              </SheetSection>
              <SheetSection title={dictionary.board.executionSection} editing={taskMode === "edit"} bodyClassName="space-y-3 px-4 py-3">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div><label className={sheetFieldLabelClassName} htmlFor="board-task-status">{dictionary.forms.status}</label>{taskMode === "view" ? <div className="mt-1.5"><TaskStatusTag task={{ status: taskStatus, blockedReason: taskBlockedReason }} /></div> : <StyledSelect id="board-task-status" value={taskStatus} onChange={(event) => setTaskStatus(event.target.value as TaskStatus)} className={cn(sheetEditControlClassName, "mt-1.5 block w-full text-foreground outline-none")}>{columnKeys.map((key) => <option key={key} value={key}>{dictionary.board.columns[key]}</option>)}</StyledSelect>}</div>
                  <div><label className={sheetFieldLabelClassName} htmlFor="board-task-priority">{dictionary.forms.priority}</label>{taskMode === "view" || !canManageItems ? <div className="mt-1.5"><TaskPriorityTag task={{ priority: taskPriority, status: taskStatus }} /></div> : <StyledSelect id="board-task-priority" value={taskPriority} onChange={(event) => setTaskPriority(event.target.value as ProjectTask["priority"])} className={cn(sheetEditControlClassName, "mt-1.5 block w-full text-foreground outline-none")}>{Object.entries(dictionary.board.priority).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</StyledSelect>}</div>
                </div>
                {taskStatus === "blocked" ? <div><label className={sheetFieldLabelClassName} htmlFor="board-task-blocked">{dictionary.forms.blockedReason}</label>{taskMode === "view" ? <p className="mt-1.5 rounded-md border border-[color:var(--project-board-blocked-reason-border)] bg-[color:var(--project-board-blocked-reason-surface)] px-3 py-2 text-body text-[color:var(--project-risk-at-risk-strong)]">{taskBlockedReason.trim() || dictionary.board.noBlockedReason}</p> : <Input id="board-task-blocked" value={taskBlockedReason} onChange={(event) => setTaskBlockedReason(event.target.value)} required className={cn(sheetEditControlClassName, "mt-1.5")} />}</div> : null}
              </SheetSection>
              <SheetSection title={dictionary.board.planningSection} editing={taskMode === "edit" && canManageItems} bodyClassName="space-y-3 px-4 py-3">
                <TaskRecipientSelector value="internal" locked />
                <div className="grid gap-4 sm:grid-cols-2">
                  <div><label className={sheetFieldLabelClassName} htmlFor="board-task-milestone">{dictionary.board.optionalMilestone}</label>{taskMode === "view" || !canManageItems ? <p className={sheetViewValueClassName}>{milestones.find((item) => item.id === taskMilestoneId)?.title ?? dictionary.board.noMilestone}</p> : <StyledSelect id="board-task-milestone" value={taskMilestoneId} onChange={(event) => setTaskMilestoneId(event.target.value)} className={cn(sheetEditControlClassName, "mt-1.5 block w-full text-foreground outline-none")}><option value="">{dictionary.board.noMilestone}</option>{milestones.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</StyledSelect>}</div>
                  <div><label className={sheetFieldLabelClassName} htmlFor="board-task-assignee">{dictionary.board.optionalAssignee}</label>{taskMode === "view" || !canManageItems ? <p className={sheetViewValueClassName}>{members.find((item) => item.profileId === taskAssigneeProfileId)?.label ?? dictionary.board.noAssignee}</p> : <StyledSelect id="board-task-assignee" value={taskAssigneeProfileId} onChange={(event) => setTaskAssigneeProfileId(event.target.value)} className={cn(sheetEditControlClassName, "mt-1.5 block w-full text-foreground outline-none")}><option value="">{dictionary.board.noAssignee}</option>{assignableMembers.map((item) => <option key={item.profileId} value={item.profileId}>{item.label}</option>)}</StyledSelect>}</div>
                </div>
              </SheetSection>
              <SheetSection title={dictionary.board.calendarSection} editing={taskMode === "edit" && canManageItems} bodyClassName="px-4 py-3">
                <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className={sheetFieldLabelClassName} htmlFor="board-task-start">{dictionary.board.optionalStartDate}</label>
                  {taskMode === "view" || !canManageItems ? (
                    <p className={sheetViewValueClassName}>{taskStartDateValue ? format(taskStartDateValue, "dd/MM/yyyy") : dictionary.board.noDate}</p>
                  ) : (
                    <Popover><PopoverTrigger asChild><Button id="board-task-start" type="button" variant="ghost" className={cn(sheetEditControlClassName, "mt-1.5 h-9 w-full justify-start px-2.5 text-body", taskStartDateValue ? "text-foreground" : "text-foreground/45")}><CalendarIcon className="mr-2 size-4" />{taskStartDateValue ? format(taskStartDateValue, "dd/MM/yyyy") : dictionary.board.selectDate}</Button></PopoverTrigger><PopoverContent className="w-auto p-0" align="start"><Calendar mode="single" captionLayout="dropdown" className="rounded-lg border" selected={taskStartDateValue} onSelect={(date) => setTaskStartDate(toIsoDate(date))} initialFocus /></PopoverContent></Popover>
                  )}
                </div>
                <div>
                  <label className={sheetFieldLabelClassName} htmlFor="board-task-due">{dictionary.board.optionalDueDate}</label>
                  {taskMode === "view" || !canManageItems ? (
                    <p className={sheetViewValueClassName}>{taskDueDateValue ? format(taskDueDateValue, "dd/MM/yyyy") : dictionary.board.noDate}</p>
                  ) : (
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button id="board-task-due" type="button" variant="ghost" className={cn(sheetEditControlClassName, "mt-1.5 h-9 w-full justify-start px-2.5 text-body", taskDueDateValue ? "text-foreground" : "text-foreground/45")}>
                          <CalendarIcon className="mr-2 size-4" />
                          {taskDueDateValue ? format(taskDueDateValue, "dd/MM/yyyy") : dictionary.board.selectDate}
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent className="w-auto p-0" align="start">
                        <Calendar mode="single" captionLayout="dropdown" className="rounded-lg border" selected={taskDueDateValue} onSelect={(date) => setTaskDueDate(toIsoDate(date))} initialFocus />
                      </PopoverContent>
                    </Popover>
                  )}
                </div>
                </div>
                {taskMode === "edit" && canManageItems && taskStartDate && taskDueDate && taskDueDate < taskStartDate ? <p className="mt-2 text-meta text-[color:var(--destructive)]">{dictionary.board.invalidDateRange}</p> : null}
              </SheetSection>
              {taskMode === "edit" && canManageItems ? <Button type="button" variant="link" size="link" className="w-fit p-0 text-body text-[color:var(--destructive)]" onClick={() => setTaskDeleteDialogOpen(true)} disabled={isDeletingTask || isSavingTask}><Trash2 className="mr-1.5 size-3.5" />{dictionary.board.deleteTask}</Button> : null}
            </div>
            <SheetFooter className={`${sheetFooterClassName} gap-2`}>
              {taskMode === "view" ? canUpdateTask ? (
                <Button type="button" className="w-full" onClick={() => {
                  setTaskEditBaseline({ title: taskTitle, description: taskDescription, status: taskStatus, priority: taskPriority, milestoneId: taskMilestoneId, assigneeProfileId: taskAssigneeProfileId, startDate: taskStartDate, dueDate: taskDueDate, blockedReason: taskBlockedReason });
                  setTaskMode("edit");
                }}><PencilLine className="mr-2 size-4" />{dictionary.board.editTask}</Button>
              ) : null : (
                <Button type="submit" className="w-full" disabled={isSavingTask || !taskTitle.trim() || !isTaskEditDirty || (taskStatus === "blocked" && !taskBlockedReason.trim()) || Boolean(taskStartDate && taskDueDate && taskDueDate < taskStartDate)}><Save className="mr-2 size-4" />{isSavingTask ? dictionary.board.saving : dictionary.board.saveTask}</Button>
              )}
            </SheetFooter>
          </form>
        </SheetContent>
      </Sheet>
      <AlertDialog open={isTaskDeleteDialogOpen} onOpenChange={setTaskDeleteDialogOpen}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>{dictionary.board.deleteTitle}</AlertDialogTitle><AlertDialogDescription>{dictionary.board.deleteDescription}</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>{dictionary.actions.cancel}</AlertDialogCancel><AlertDialogAction onClick={() => void deleteTask()} disabled={isDeletingTask}>{isDeletingTask ? dictionary.board.deleting : dictionary.board.confirmDelete}</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
    </>
  );
}

// Owns the reason text for the same reason: typing it must not re-render the board.
function BlockedMoveDialog({ ref, onConfirm }: { ref: Ref<BlockedMoveDialogHandle>; onConfirm: (move: PendingBlockedMove, reason: string) => void }) {
  const dictionary = useProjectsUiDictionary();
  const [isBlockReasonDialogOpen, setBlockReasonDialogOpen] = useState(false);
  const [pendingBlockedMove, setPendingBlockedMove] = useState<PendingBlockedMove | null>(null);
  const [blockedMoveReason, setBlockedMoveReason] = useState("");

  useImperativeHandle(ref, () => ({
    requestReason(move, initialReason) {
      setPendingBlockedMove(move);
      setBlockedMoveReason(initialReason);
      setBlockReasonDialogOpen(true);
    },
  }));

  return (
    <AlertDialog open={isBlockReasonDialogOpen} onOpenChange={(next) => { setBlockReasonDialogOpen(next); if (!next) setPendingBlockedMove(null); }}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>{dictionary.board.blockedDialogTitle}</AlertDialogTitle><AlertDialogDescription>{dictionary.board.blockedDialogDescription}</AlertDialogDescription></AlertDialogHeader><Input value={blockedMoveReason} onChange={(event) => setBlockedMoveReason(event.target.value)} placeholder={dictionary.board.blockedPlaceholder} /><AlertDialogFooter><AlertDialogCancel>{dictionary.board.closeBlockedDialog}</AlertDialogCancel><AlertDialogAction onClick={() => { const pending = pendingBlockedMove; if (!pending || !blockedMoveReason.trim()) { toast.error(dictionary.board.blockedReasonRequired); return; } setBlockReasonDialogOpen(false); setPendingBlockedMove(null); onConfirm(pending, blockedMoveReason.trim()); }}>{dictionary.board.confirmBlock}</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
  );
}
