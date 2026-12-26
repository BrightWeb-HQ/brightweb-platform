import { requireServerUserAccess } from "@brightweblabs/core-auth/server";
import {
  createClientProjectDetailGetHandler,
  createClientProjectsGetHandler,
  createProjectClientAccessGetHandler,
  createProjectClientAccessPatchHandler,
  createProjectOrganizationsPatchHandler,
  createProjectsActivityGetHandler,
  createProjectsAssignableProfilesGetHandler,
  createProjectsDashboardGetHandler,
  createProjectsDashboardOverviewGetHandler,
  createProjectsDeleteHandler,
  createProjectsGetHandler,
  createProjectsLinksDeleteHandler,
  createProjectsLinksPatchHandler,
  createProjectsLinksPostHandler,
  createProjectsMembersPutHandler,
  createProjectsMilestonesDeleteHandler,
  createProjectsMilestonesPatchHandler,
  createProjectsMilestonesPostHandler,
  createProjectsOrganizationsGetHandler,
  createProjectsOrganizationsPostHandler,
  createProjectsPatchHandler,
  createProjectsPostHandler,
  createProjectsStatsGetHandler,
  createProjectsSetupOptionsGetHandler,
  createProjectsTasksDeleteHandler,
  createProjectsTasksPatchHandler,
  createProjectsTasksPostHandler,
  createTasksDashboardGetHandler,
} from "./http";
import {
  createProjectWithAccess,
  getClientProject,
  getProjectClientAccess,
  listClientOrganizations,
  listClientProjects,
  updateProjectClientAccess,
  updateProjectOrganizations,
} from "./client-access";
import {
  getProjectPortfolioStats,
  listProjects,
} from "./data";
import {
  getProjectsDashboardData,
  getTasksDashboardData,
} from "./dashboard";
import {
  applyProjectMilestoneUpdate,
  applyProjectTaskUpdate,
  applyProjectUpdate,
  createProjectLink,
  createProjectOrganization,
  createProjectTask,
  deleteProject,
  deleteProjectLink,
  getProjectDashboard,
  getProjectAccess,
  getProjectTaskAssignment,
  insertProjectMilestone,
  listProjectActivity,
  queryProjectActivity,
  listProjectAssignableProfiles,
  listProjectSetupOptionsForManagement,
  removeProjectMilestone,
  removeProjectTask,
  syncProjectMembers,
  updateProjectLink,
} from "./server";

const projectsDependencies = {
  getAccess: requireServerUserAccess,
  listProjects,
  getPortfolioStats: getProjectPortfolioStats,
  getProjectsDashboardData,
  getTasksDashboardData,
  getDashboard: getProjectDashboard,
  listActivity: listProjectActivity,
  queryActivity: queryProjectActivity,
  listAssignableProfiles: listProjectAssignableProfiles,
  createOrganization: createProjectOrganization,
  updateProject: applyProjectUpdate,
  deleteProject,
  syncMembers: syncProjectMembers,
  createMilestone: insertProjectMilestone,
  updateMilestone: applyProjectMilestoneUpdate,
  deleteMilestone: removeProjectMilestone,
  createTask: createProjectTask,
  updateTask: applyProjectTaskUpdate,
  deleteTask: removeProjectTask,
  createLink: createProjectLink,
  updateLink: updateProjectLink,
  deleteLink: deleteProjectLink,
  listClientProjects,
  listClientOrganizations,
  getClientProject,
  getProjectClientAccess,
  updateProjectClientAccess,
  updateProjectOrganizations,
  listProjectSetupOptions: listProjectSetupOptionsForManagement,
  createProjectWithAccess,
  getProjectAccess,
  getProjectTaskAssignment,
};

export const handleClientProjectsGetRequest = createClientProjectsGetHandler(projectsDependencies);
export const handleClientProjectDetailGetRequest = createClientProjectDetailGetHandler(projectsDependencies);
export const handleProjectClientAccessGetRequest = createProjectClientAccessGetHandler(projectsDependencies);
export const handleProjectClientAccessPatchRequest = createProjectClientAccessPatchHandler(projectsDependencies);
export const handleProjectOrganizationsPatchRequest = createProjectOrganizationsPatchHandler(projectsDependencies);
export const handleProjectsSetupOptionsGetRequest = createProjectsSetupOptionsGetHandler(projectsDependencies);

export const handleProjectsGetRequest = createProjectsGetHandler(projectsDependencies);
export const handleProjectsStatsGetRequest = createProjectsStatsGetHandler(projectsDependencies);
export const handleProjectsDashboardOverviewGetRequest =
  createProjectsDashboardOverviewGetHandler(projectsDependencies);
export const handleTasksDashboardGetRequest = createTasksDashboardGetHandler(projectsDependencies);
export const handleProjectsDashboardGetRequest = createProjectsDashboardGetHandler(projectsDependencies);
export const handleProjectsActivityGetRequest = createProjectsActivityGetHandler(projectsDependencies);
export const handleProjectsOrganizationsGetRequest = createProjectsOrganizationsGetHandler(projectsDependencies);
export const handleProjectsAssignableProfilesGetRequest =
  createProjectsAssignableProfilesGetHandler(projectsDependencies);
export const handleProjectsOrganizationsPostRequest =
  createProjectsOrganizationsPostHandler(projectsDependencies);
export const handleProjectsPostRequest = createProjectsPostHandler(projectsDependencies);
export const handleProjectsPatchRequest = createProjectsPatchHandler(projectsDependencies);
export const handleProjectsDeleteRequest = createProjectsDeleteHandler(projectsDependencies);
export const handleProjectsMembersPutRequest = createProjectsMembersPutHandler(projectsDependencies);
export const handleProjectsMilestonesPostRequest =
  createProjectsMilestonesPostHandler(projectsDependencies);
export const handleProjectsMilestonesPatchRequest =
  createProjectsMilestonesPatchHandler(projectsDependencies);
export const handleProjectsMilestonesDeleteRequest =
  createProjectsMilestonesDeleteHandler(projectsDependencies);
export const handleProjectsTasksPostRequest = createProjectsTasksPostHandler(projectsDependencies);
export const handleProjectsTasksPatchRequest = createProjectsTasksPatchHandler(projectsDependencies);
export const handleProjectsTasksDeleteRequest = createProjectsTasksDeleteHandler(projectsDependencies);
export const handleProjectsLinksPostRequest = createProjectsLinksPostHandler(projectsDependencies);
export const handleProjectsLinksPatchRequest = createProjectsLinksPatchHandler(projectsDependencies);
export const handleProjectsLinksDeleteRequest = createProjectsLinksDeleteHandler(projectsDependencies);
