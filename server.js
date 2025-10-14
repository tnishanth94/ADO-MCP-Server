import {
  CallToolRequestSchema,
  ListToolsRequestSchema
} from "@modelcontextprotocol/sdk/types.js";

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { exec } from "child_process";
import fetch from "node-fetch";
import fs from "fs";
import path from "path";
import { promisify } from "util";

const execAsync = promisify(exec);

const ADO_ORG = process.env.ADO_ORG;
const ADO_PROJECT = process.env.ADO_PROJECT;
const ADO_PAT = process.env.ADO_PAT;
const ADO_API_VERSION = "7.0";
const GIT_USER_NAME = process.env.GIT_USER_NAME;
const GIT_USER_EMAIL = process.env.GIT_USER_EMAIL;
const DEFAULT_AREA_PATH = '';


const server = new Server(
  {
    name: "ADO MCP Server",
    version: "1.0.0"
  },
  {
    capabilities: { tools: {} }
  }
);

async function fetchWorkItem(id) {
  const url = `https://dev.azure.com/${ADO_ORG}/${ADO_PROJECT}/_apis/wit/workitems/${id}?api-version=7.0&$expand=all`;
  const auth = Buffer.from(`:${ADO_PAT}`).toString("base64");

  const res = await fetch(url, {
    headers: {
      "Authorization": `Basic ${auth}`,
      "Content-Type": "application/json"
    }
  });

  if (!res.ok) {
    throw new Error(`Azure DevOps API error ${res.status}: ${await res.text()}`);
  }

  const data = await res.json();
  return {
    id: data.id,
    title: data.fields["System.Title"],
    state: data.fields["System.State"],
    assignedTo: data.fields["System.AssignedTo"]?.displayName || null,
    description: data.fields["System.Description"] || null,
    priority: data.fields["Microsoft.VSTS.Common.Priority"] || null,
    storyPoints: data.fields["Microsoft.VSTS.Scheduling.StoryPoints"] || null,
    createdBy: data.fields["System.CreatedBy"]?.displayName || null,
    createdDate: data.fields["System.CreatedDate"] || null,
    changedDate: data.fields["System.ChangedDate"] || null,
    areaPath: data.fields["System.AreaPath"] || null,
    iterationPath: data.fields["System.IterationPath"] || null,
    workItemType: data.fields["System.WorkItemType"] || null,
    acceptanceCriteria: data.fields["Microsoft.VSTS.Common.AcceptanceCriteria"] || null
  };
}

async function createUserStory(params) {
  const url = `https://dev.azure.com/${ADO_ORG}/${ADO_PROJECT}/_apis/wit/workitems/$User%20Story?api-version=7.0`;
  const auth = Buffer.from(`:${ADO_PAT}`).toString("base64");
  
  const operations = [
    {
      "op": "add",
      "path": "/fields/System.Title",
      "value": params.title
    },
    {
      "op": "add",
      "path": "/fields/System.Description",
      "value": params.description || ""
    }
  ];
  
  if (params.iterationPath) {
    operations.push({
      "op": "add",
      "path": "/fields/System.IterationPath",
      "value": params.iterationPath
    });
  }
  
  const areaPath = params.areaPath || DEFAULT_AREA_PATH;
  operations.push({
    "op": "add",
    "path": "/fields/System.AreaPath",
    "value": areaPath
  });
  
  if (params.parentId) {
    operations.push({
      "op": "add",
      "path": "/relations/-",
      "value": {
        "rel": "System.LinkTypes.Hierarchy-Reverse",
        "url": `https://dev.azure.com/${ADO_ORG}/${ADO_PROJECT}/_apis/wit/workItems/${params.parentId}`
      }
    });
  }
  
  if (params.priority) {
    operations.push({
      "op": "add",
      "path": "/fields/Microsoft.VSTS.Common.Priority",
      "value": params.priority
    });
  }
  
  if (params.storyPoints) {
    operations.push({
      "op": "add",
      "path": "/fields/Microsoft.VSTS.Scheduling.StoryPoints",
      "value": params.storyPoints
    });
  }
  
  if (params.acceptanceCriteria) {
    operations.push({
      "op": "add",
      "path": "/fields/Microsoft.VSTS.Common.AcceptanceCriteria",
      "value": params.acceptanceCriteria
    });
  }
  
  if (params.assignedTo) {
    operations.push({
      "op": "add",
      "path": "/fields/System.AssignedTo",
      "value": params.assignedTo
    });
  }

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Authorization": `Basic ${auth}`,
      "Content-Type": "application/json-patch+json"
    },
    body: JSON.stringify(operations)
  });

  if (!res.ok) {
    throw new Error(`Azure DevOps API error ${res.status}: ${await res.text()}`);
  }

  return await res.json();
}

async function fetchTestCase(id) {
  const url = `https://dev.azure.com/${ADO_ORG}/${ADO_PROJECT}/_apis/test/testcases/${id}?api-version=${ADO_API_VERSION}`;
  const auth = Buffer.from(`:${ADO_PAT}`).toString("base64");

  const res = await fetch(url, {
    headers: {
      "Authorization": `Basic ${auth}`,
      "Content-Type": "application/json"
    }
  });

  if (!res.ok) {
    throw new Error(`Azure DevOps API error ${res.status}: ${await res.text()}`);
  }

  const testCase = await res.json();
  
  const workItemUrl = `https://dev.azure.com/${ADO_ORG}/${ADO_PROJECT}/_apis/wit/workitems/${id}?api-version=${ADO_API_VERSION}&$expand=all`;
  const workItemRes = await fetch(workItemUrl, {
    headers: {
      "Authorization": `Basic ${auth}`,
      "Content-Type": "application/json"
    }
  });
  
  if (!workItemRes.ok) {
    throw new Error(`Azure DevOps API error ${workItemRes.status}: ${await workItemRes.text()}`);
  }
  
  const workItemData = await workItemRes.json();
  
  const steps = [];
  if (workItemData.fields["Microsoft.VSTS.TCM.Steps"]) {
    const stepsContent = workItemData.fields["Microsoft.VSTS.TCM.Steps"];
    
    const stepsMatch = stepsContent.match(/<steps>(.*?)<\/steps>/s);
    if (stepsMatch && stepsMatch[1]) {
      const stepMatches = stepsMatch[1].matchAll(/<step id="(.*?)".*?>(.*?)<\/step>/gs);
      for (const match of stepMatches) {
        const stepId = match[1];
        const stepContent = match[2];
        
        const actionMatch = stepContent.match(/<parameterizedString>(.*?)<\/parameterizedString>/s);
        const expectedResultMatch = stepContent.match(/<description>(.*?)<\/description>/s);
        
        steps.push({
          id: stepId,
          action: actionMatch ? actionMatch[1] : "",
          expectedResult: expectedResultMatch ? expectedResultMatch[1] : ""
        });
      }
    }
  }
  
  return {
    id: testCase.id,
    title: workItemData.fields["System.Title"],
    state: workItemData.fields["System.State"],
    areaPath: workItemData.fields["System.AreaPath"] || null,
    iterationPath: workItemData.fields["System.IterationPath"] || null,
    priority: workItemData.fields["Microsoft.VSTS.Common.Priority"] || null,
    steps: steps,
    assignedTo: workItemData.fields["System.AssignedTo"]?.displayName || null,
    createdDate: workItemData.fields["System.CreatedDate"] || null,
    changedDate: workItemData.fields["System.ChangedDate"] || null
  };
}

async function createTestCase(params) {
  const url = `https://dev.azure.com/${ADO_ORG}/${ADO_PROJECT}/_apis/wit/workitems/$Test%20Case?api-version=${ADO_API_VERSION}`;
  const auth = Buffer.from(`:${ADO_PAT}`).toString("base64");
  
  const operations = [
    {
      "op": "add",
      "path": "/fields/System.Title",
      "value": params.title
    }
  ];
  
  if (params.description) {
    operations.push({
      "op": "add",
      "path": "/fields/System.Description",
      "value": params.description
    });
  }
  
  if (params.iterationPath) {
    operations.push({
      "op": "add",
      "path": "/fields/System.IterationPath",
      "value": params.iterationPath
    });
  }

  const areaPath = params.areaPath || DEFAULT_AREA_PATH;
  operations.push({
    "op": "add",
    "path": "/fields/System.AreaPath",
    "value": areaPath
  });
  
  if (params.priority) {
    operations.push({
      "op": "add",
      "path": "/fields/Microsoft.VSTS.Common.Priority",
      "value": params.priority
    });
  }
  
  if (params.assignedTo) {
    operations.push({
      "op": "add",
      "path": "/fields/System.AssignedTo",
      "value": params.assignedTo
    });
  }
  
  if (params.steps && params.steps.length > 0) {
    let stepsXml = '<steps id="0">';
    
    for (let i = 0; i < params.steps.length; i++) {
      const step = params.steps[i];
      stepsXml += `<step id="${i + 1}" type="ActionStep">`;
      stepsXml += `<parameterizedString isformatted="true">${escapeXml(step.action)}</parameterizedString>`;
      stepsXml += `<description isformatted="true">${escapeXml(step.expectedResult)}</description>`;
      stepsXml += '</step>';
    }
    
    stepsXml += '</steps>';
    
    operations.push({
      "op": "add",
      "path": "/fields/Microsoft.VSTS.TCM.Steps",
      "value": stepsXml
    });
  }
  
  if (params.parentId) {
    operations.push({
      "op": "add",
      "path": "/relations/-",
      "value": {
        "rel": "System.LinkTypes.Hierarchy-Reverse",
        "url": `https://dev.azure.com/${ADO_ORG}/${ADO_PROJECT}/_apis/wit/workItems/${params.parentId}`
      }
    });
  }
  
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Authorization": `Basic ${auth}`,
      "Content-Type": "application/json-patch+json"
    },
    body: JSON.stringify(operations)
  });

  if (!res.ok) {
    throw new Error(`Azure DevOps API error ${res.status}: ${await res.text()}`);
  }

  return await res.json();
}

async function updateWorkItem(params) {
  const url = `https://dev.azure.com/${ADO_ORG}/${ADO_PROJECT}/_apis/wit/workitems/${params.id}?api-version=${ADO_API_VERSION}`;
  const auth = Buffer.from(`:${ADO_PAT}`).toString("base64");
  
  const operations = [];
  
  if (params.title) {
    operations.push({
      "op": "add",
      "path": "/fields/System.Title",
      "value": params.title
    });
  }
  
  if (params.description) {
    operations.push({
      "op": "add",
      "path": "/fields/System.Description",
      "value": params.description
    });
  }
  
  if (params.iterationPath) {
    operations.push({
      "op": "add",
      "path": "/fields/System.IterationPath",
      "value": params.iterationPath
    });
  }
  
  if (params.areaPath) {
    operations.push({
      "op": "add",
      "path": "/fields/System.AreaPath",
      "value": params.areaPath
    });
  }
  
  if (params.priority) {
    operations.push({
      "op": "add",
      "path": "/fields/Microsoft.VSTS.Common.Priority",
      "value": params.priority
    });
  }
  
  if (params.storyPoints) {
    operations.push({
      "op": "add",
      "path": "/fields/Microsoft.VSTS.Scheduling.StoryPoints",
      "value": params.storyPoints
    });
  }
  
  if (params.acceptanceCriteria) {
    operations.push({
      "op": "add",
      "path": "/fields/Microsoft.VSTS.Common.AcceptanceCriteria",
      "value": params.acceptanceCriteria
    });
  }
  
  if (params.assignedTo) {
    operations.push({
      "op": "add",
      "path": "/fields/System.AssignedTo",
      "value": params.assignedTo
    });
  }
  
  if (params.state) {
    operations.push({
      "op": "add",
      "path": "/fields/System.State",
      "value": params.state
    });
  }

  if (operations.length === 0) {
    throw new Error("No fields to update were provided");
  }
  
  const res = await fetch(url, {
    method: "PATCH",
    headers: {
      "Authorization": `Basic ${auth}`,
      "Content-Type": "application/json-patch+json"
    },
    body: JSON.stringify(operations)
  });

  if (!res.ok) {
    throw new Error(`Azure DevOps API error ${res.status}: ${await res.text()}`);
  }

  return await res.json();
}

async function createTask(params) {
  const url = `https://dev.azure.com/${ADO_ORG}/${ADO_PROJECT}/_apis/wit/workitems/$Task?api-version=${ADO_API_VERSION}`;
  const auth = Buffer.from(`:${ADO_PAT}`).toString("base64");
  
  let parentWorkItem = null;
  if (params.parentId) {
    try {
      parentWorkItem = await fetchWorkItem(params.parentId);
    } catch (error) {
      throw new Error(`Failed to fetch parent work item ${params.parentId}: ${error.message}`);
    }
  }
  
  const operations = [
    {
      "op": "add",
      "path": "/fields/System.Title",
      "value": params.title
    }
  ];
  
  if (params.description) {
    operations.push({
      "op": "add",
      "path": "/fields/System.Description",
      "value": params.description
    });
  }
  
  const state = params.state || "New";
  operations.push({
    "op": "add",
    "path": "/fields/System.State",
    "value": state
  });
  
  if (params.parentId) {
    operations.push({
      "op": "add",
      "path": "/relations/-",
      "value": {
        "rel": "System.LinkTypes.Hierarchy-Reverse",
        "url": `https://dev.azure.com/${ADO_ORG}/${ADO_PROJECT}/_apis/wit/workItems/${params.parentId}`
      }
    });
  }
  
  const iterationPath = params.iterationPath || (parentWorkItem ? parentWorkItem.iterationPath : null);
  if (iterationPath) {
    operations.push({
      "op": "add",
      "path": "/fields/System.IterationPath",
      "value": iterationPath
    });
  }
  
  const areaPath = params.areaPath || (parentWorkItem ? parentWorkItem.areaPath : DEFAULT_AREA_PATH);
  if (areaPath) {
    operations.push({
      "op": "add",
      "path": "/fields/System.AreaPath",
      "value": areaPath
    });
  }
  
  if (params.priority) {
    operations.push({
      "op": "add",
      "path": "/fields/Microsoft.VSTS.Common.Priority",
      "value": params.priority
    });
  }
  
  if (params.assignedTo) {
    operations.push({
      "op": "add",
      "path": "/fields/System.AssignedTo",
      "value": params.assignedTo
    });
  }
  
  if (params.activity) {
    operations.push({
      "op": "add",
      "path": "/fields/Microsoft.VSTS.Common.Activity",
      "value": params.activity
    });
  }
  
  if (params.estimatedHours) {
    operations.push({
      "op": "add",
      "path": "/fields/Microsoft.VSTS.Scheduling.OriginalEstimate",
      "value": params.estimatedHours
    });
  }
  
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Authorization": `Basic ${auth}`,
      "Content-Type": "application/json-patch+json"
    },
    body: JSON.stringify(operations)
  });

  if (!res.ok) {
    throw new Error(`Azure DevOps API error ${res.status}: ${await res.text()}`);
  }

  return await res.json();
}

function escapeXml(unsafe) {
  return unsafe
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

async function createPullRequest(params) {
  const { 
    title, 
    description, 
    sourceRefName, 
    targetRefName = 'refs/heads/main',
    repositoryId,
    workItemId,
    autoCompleteSetBy,
    generateCommitMessage = true,
    filePaths = [],
    workingDirectory
  } = params;

  try {
    const execInDir = async (command) => {
      const options = workingDirectory ? { cwd: workingDirectory } : {};
      return await execAsync(command, options);
    };

    let isGitRepo = false;
    try {
      await execInDir('git rev-parse --git-dir');
      isGitRepo = true;
    } catch (error) {
      const dirMessage = workingDirectory ? `Directory '${workingDirectory}'` : 'Current directory';
      throw new Error(`${dirMessage} is not a git repository. Please provide a valid git repository path in the workingDirectory parameter or navigate to a git repository.`);
    }

    if (isGitRepo) {
      await execInDir(`git config user.name "${GIT_USER_NAME}"`);
      await execInDir(`git config user.email "${GIT_USER_EMAIL}"`);
    }

    const { stdout: currentBranch } = await execInDir('git branch --show-current');
    const branchName = sourceRefName.replace('refs/heads/', '');
    
    try {
      await execInDir(`git checkout -b ${branchName}`);
    } catch (error) {
      try {
        await execInDir(`git checkout ${branchName}`);
      } catch (switchError) {
        throw new Error(`Failed to create or switch to branch ${branchName}: ${switchError.message}`);
      }
    }

    if (filePaths.length > 0) {
      for (const filePath of filePaths) {
        try {
          await execInDir(`git add "${filePath}"`);
        } catch (error) {
          throw new Error(`Failed to add file ${filePath}: ${error.message}`);
        }
      }
    } else {
      await execInDir('git add -A');
    }

    const { stdout: statusOutput } = await execInDir('git status --porcelain');
    if (!statusOutput.trim()) {
      throw new Error('No changes to commit. Please make some changes before creating a pull request.');
    }


    let commitMessage = title;
    if (generateCommitMessage && workItemId) {
      try {
        const workItem = await fetchWorkItem(workItemId);
        commitMessage = `${workItem.workItemType} #${workItemId}: ${workItem.title}\n\n${description || workItem.description || ''}`;
      } catch (error) {
        console.warn('Could not fetch work item for commit message:', error.message);
      }
    }


    await execInDir(`git commit -m "${commitMessage.replace(/"/g, '\\"')}"`); 


    try {
      await execInDir(`git push origin ${branchName}`);
    } catch (error) {

      if (error.message.includes('no upstream branch')) {
        await execInDir(`git push --set-upstream origin ${branchName}`);
      } else {
        throw new Error(`Failed to push branch ${branchName}: ${error.message}`);
      }
    }


    const auth = Buffer.from(`:${ADO_PAT}`).toString("base64");
    const url = `https://dev.azure.com/${ADO_ORG}/${ADO_PROJECT}/_apis/git/repositories/${repositoryId}/pullrequests?api-version=${ADO_API_VERSION}`;
    
    const prData = {
      sourceRefName,
      targetRefName,
      title,
      description: description || '',
      reviewers: [],
      workItemRefs: workItemId ? [{
        id: workItemId.toString(),
        url: `https://dev.azure.com/${ADO_ORG}/${ADO_PROJECT}/_apis/wit/workItems/${workItemId}`
      }] : []
    };

    if (autoCompleteSetBy) {
      prData.completionOptions = {
        deleteSourceBranch: true,
        mergeCommitMessage: commitMessage,
        squashMerge: false
      };
      prData.autoCompleteSetBy = {
        id: autoCompleteSetBy
      };
    }

    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Authorization": `Basic ${auth}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(prData)
    });

    if (!res.ok) {
      const errorText = await res.text();
      throw new Error(`Azure DevOps API error ${res.status}: ${errorText}`);
    }

    const result = await res.json();
    
    return {
      pullRequestId: result.pullRequestId,
      title: result.title,
      status: result.status,
      createdBy: result.createdBy.displayName,
      sourceRefName: result.sourceRefName,
      targetRefName: result.targetRefName,
      url: `https://dev.azure.com/${ADO_ORG}/${ADO_PROJECT}/_git/${result.repository.name}/pullrequest/${result.pullRequestId}`,
      commitId: result.lastMergeCommit?.commitId || 'N/A',
      workingDirectory: workingDirectory || 'current directory'
    };

  } catch (error) {
    throw new Error(`Failed to create pull request: ${error.message}`);
  }
}

async function fetchWorkItemsByAreaPath(params) {
  const auth = Buffer.from(`:${ADO_PAT}`).toString("base64");
  
  let query = `SELECT [System.Id], [System.Title], [System.WorkItemType], [System.State], [System.CreatedDate], [System.AssignedTo] FROM WorkItems WHERE [System.AreaPath] UNDER '${params.areaPath}'`;
  
  if (params.workItemTypes && params.workItemTypes.length > 0) {
    query += ` AND (`;
    
    for (let i = 0; i < params.workItemTypes.length; i++) {
      if (i > 0) {
        query += " OR ";
      }
      query += `[System.WorkItemType] = '${params.workItemTypes[i]}'`;
    }
    
    query += ")";
  }
  
  query += ` ORDER BY [System.WorkItemType], [System.Id]`;
  
  const requestBody = {
    query: query
  };
  
  const wiqlUrl = `https://dev.azure.com/${ADO_ORG}/${ADO_PROJECT}/_apis/wit/wiql?api-version=${ADO_API_VERSION}`;
  const wiqlRes = await fetch(wiqlUrl, {
    method: "POST",
    headers: {
      "Authorization": `Basic ${auth}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(requestBody)
  });
  
  if (!wiqlRes.ok) {
    throw new Error(`Azure DevOps API error ${wiqlRes.status}: ${await wiqlRes.text()}`);
  }
  
  const wiqlData = await wiqlRes.json();
  
  if (!wiqlData.workItems || wiqlData.workItems.length === 0) {
    return [];
  }
  
  const workItemIds = wiqlData.workItems.map(item => item.id);
  const batchSize = 200;
  let allWorkItems = [];
  
  for (let i = 0; i < workItemIds.length; i += batchSize) {
    const batchIds = workItemIds.slice(i, i + batchSize);
    const idsParam = batchIds.join(',');
    
    const batchUrl = `https://dev.azure.com/${ADO_ORG}/${ADO_PROJECT}/_apis/wit/workitems?ids=${idsParam}&api-version=${ADO_API_VERSION}&$expand=all&fields=System.Id,System.Title,System.WorkItemType,System.State,System.CreatedDate,System.AssignedTo,System.Description,System.IterationPath,Microsoft.VSTS.Common.Priority,Microsoft.VSTS.Scheduling.StoryPoints`;
    
    const batchRes = await fetch(batchUrl, {
      headers: {
        "Authorization": `Basic ${auth}`,
        "Content-Type": "application/json"
      }
    });
    
    if (!batchRes.ok) {
      throw new Error(`Azure DevOps API error ${batchRes.status}: ${await batchRes.text()}`);
    }
    
    const batchData = await batchRes.json();
    allWorkItems = allWorkItems.concat(batchData.value);
  }
  
  const processedItems = allWorkItems.map(item => ({
    id: item.id,
    title: item.fields["System.Title"],
    workItemType: item.fields["System.WorkItemType"],
    state: item.fields["System.State"],
    assignedTo: item.fields["System.AssignedTo"]?.displayName || null,
    createdDate: item.fields["System.CreatedDate"] || null,
    description: item.fields["System.Description"] || null,
    iterationPath: item.fields["System.IterationPath"] || null,
    priority: item.fields["Microsoft.VSTS.Common.Priority"] || null,
    storyPoints: item.fields["Microsoft.VSTS.Scheduling.StoryPoints"] || null,
    url: item._links?.html?.href || null
  }));
  
  return processedItems;
}

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: "getUserStory",
      description: "Fetch a user story (work item) from Azure DevOps by ID",
      inputSchema: {
        type: "object",
        properties: { id: { type: "number" } },
        required: ["id"]
      }
    },
    {
      name: "createUserStory",
      description: "Create a new user story in Azure DevOps",
      inputSchema: {
        type: "object",
        properties: {
          title: { type: "string" },
          description: { type: "string" },
          iterationPath: { type: "string" },
          areaPath: { type: "string" },
          parentId: { type: "number" },
          priority: { type: "number" },
          storyPoints: { type: "number" },
          acceptanceCriteria: { type: "string" },
          assignedTo: { type: "string" }
        },
        required: ["title", "iterationPath", "parentId"]
      }
    },
    {
      name: "updateWorkItem",
      description: "Update an existing work item in Azure DevOps",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "number" },
          title: { type: "string" },
          description: { type: "string" },
          iterationPath: { type: "string" },
          areaPath: { type: "string" },
          priority: { type: "number" },
          storyPoints: { type: "number" },
          acceptanceCriteria: { type: "string" },
          assignedTo: { type: "string" },
          state: { type: "string" }
        },
        required: ["id"]
      }
    },
    {
      name: "createTask",
      description: "Create a new task linked to a parent user story in Azure DevOps. The task will inherit iterationPath and areaPath from the parent if not explicitly provided. State defaults to 'New'.",
      inputSchema: {
        type: "object",
        properties: {
          title: { type: "string" },
          description: { type: "string" },
          parentId: { type: "number" },
          iterationPath: { type: "string" },
          areaPath: { type: "string" },
          priority: { type: "number" },
          assignedTo: { type: "string" },
          activity: { type: "string" },
          estimatedHours: { type: "number" },
          state: { type: "string" }
        },
        required: ["title", "parentId"]
      }
    },
    {
      name: "getTestCase",
      description: "Fetch a test case from Azure DevOps by ID",
      inputSchema: {
        type: "object",
        properties: { id: { type: "number" } },
        required: ["id"]
      }
    },
    {
      name: "createTestCase",
      description: "Create a new test case in Azure DevOps",
      inputSchema: {
        type: "object",
        properties: {
          title: { type: "string" },
          description: { type: "string" },
          iterationPath: { type: "string" },
          areaPath: { type: "string" },
          parentId: { type: "number" },
          priority: { type: "number" },
          assignedTo: { type: "string" },
          steps: { 
            type: "array",
            items: {
              type: "object",
              properties: {
                action: { type: "string" },
                expectedResult: { type: "string" }
              },
              required: ["action", "expectedResult"]
            }
          }
        },
        required: ["title", "steps"]
      }
    },
    {
      name: "getWorkItemsByAreaPath",
      description: "Fetch all work items under a specific area path in Azure DevOps",
      inputSchema: {
        type: "object",
        properties: {
          areaPath: { 
            type: "string",
            description: "The area path to search under (e.g., 'P9AG_SCSDigitalSharedPlatforms\\EOC\\Customer Visibility\\Symphony')"
          },
          workItemTypes: {
            type: "array",
            description: "Optional array of work item types to filter by (e.g., ['Feature', 'User Story', 'Bug']). If not provided, all types will be returned.",
            items: { type: "string" }
          }
        },
        required: ["areaPath"]
      }
    },
    {
      name: "generateReleaseSummaries",
      description: "Generate release summary JSON or TXT with multiple features for PPT generation",
      inputSchema: {
        type: "object",
        properties: {
          features: {
            type: "array",
            description: "List of features to include in the release summary",
            items: {
              type: "object",
              properties: {
                title: { type: "string" },
                workSummary: {
                  type: "array",
                  description: "Bullet points summarizing the work done",
                  items: { type: "string" }
                },
                businessImpact: {
                  type: "array",
                  description: "Bullet points describing the business impact",
                  items: { type: "string" }
                }
              },
              required: ["title", "workSummary", "businessImpact"]
            }
          },
          format: {
            type: "string",
            enum: ["json", "txt"],
            default: "json"
          }
        },
        required: ["features"]
      }
    },
    {
      name: "createPullRequest",
      description: "Stage code files, generate commit message, commit, push branch, and create a new Pull Request in Azure DevOps. Can specify a working directory for the git repository.",
      inputSchema: {
        type: "object",
        properties: {
          title: { 
            type: "string",
            description: "Title of the pull request"
          },
          description: { 
            type: "string",
            description: "Description of the pull request"
          },
          sourceRefName: { 
            type: "string",
            description: "Source branch reference name (e.g., 'refs/heads/feature/new-feature')"
          },
          targetRefName: { 
            type: "string",
            description: "Target branch reference name (defaults to 'refs/heads/main')",
            default: "refs/heads/main"
          },
          repositoryId: { 
            type: "string",
            description: "Repository ID or name in Azure DevOps"
          },
          workItemId: { 
            type: "number",
            description: "Optional work item ID to link to the pull request"
          },
          autoCompleteSetBy: { 
            type: "string",
            description: "Optional user ID to set auto-complete on the PR"
          },
          generateCommitMessage: { 
            type: "boolean",
            description: "Whether to generate commit message from work item (defaults to true)",
            default: true
          },
          filePaths: {
            type: "array",
            description: "Optional array of specific file paths to stage. If empty, stages all changes",
            items: { type: "string" }
          },
          workingDirectory: {
            type: "string",
            description: "Optional path to the git repository directory. If not provided, uses current directory."
          }
        },
        required: ["title", "sourceRefName", "repositoryId"]
      }
    },
    // {
    //   name: "createWikiPage",
    //   description: "Create or update a wiki page in Azure DevOps",
    //   inputSchema: {
    //     type: "object",
    //     properties: {
    //       wikiName: { 
    //         type: "string",
    //         description: "The name of the wiki in Azure DevOps"
    //       },
    //       path: { 
    //         type: "string", 
    //         description: "Path to the wiki page (e.g., 'MyFolder/MyPage')"
    //       },
    //       content: { 
    //         type: "string", 
    //         description: "Markdown content of the wiki page"
    //       },
    //       comment: { 
    //         type: "string", 
    //         description: "Optional comment for the wiki update",
    //         default: "Updated via API"
    //       }
    //     },
    //     required: ["wikiName", "path", "content"]
    //   }
    // }
  ]
}));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  if (req.params.name === "getUserStory") {
    const { id } = req.params.arguments;
    const workItem = await fetchWorkItem(id);
    console.log(workItem);
    let responseText = `Work Item #${workItem.id}: "${workItem.title}"\n`;
    responseText += `------------------------------------------\n`;
    responseText += `State: ${workItem.state}\n`;
    if (workItem.assignedTo) {
      responseText += `Assigned to: ${workItem.assignedTo}\n`;
    }
    
    responseText += `---------\n`;
    responseText += `Type: ${workItem.workItemType || 'Not specified'}\n`;
    responseText += `Area Path: ${workItem.areaPath || 'Not specified'}\n`;
    responseText += `Iteration Path: ${workItem.iterationPath || 'Not specified'}\n`;
    
    responseText += `--------\n`;
    if (workItem.priority) {
      responseText += `Priority: ${workItem.priority}\n`;
    }
    if (workItem.storyPoints) {
      responseText += `Story Points: ${workItem.storyPoints}\n`;
    }
    
    responseText += `------\n`;
    if (workItem.createdDate) {
      responseText += `Created: ${new Date(workItem.createdDate).toLocaleString()} by ${workItem.createdBy || 'Unknown'}\n`;
    }
    if (workItem.changedDate) {
      responseText += `Last Modified: ${new Date(workItem.changedDate).toLocaleString()}\n`;
    }
    
    if (workItem.description) {
      responseText += `\n**Description:**\n`;
      responseText += `-----------\n`;
      responseText += `${workItem.description}\n`;
    }
    
    if (workItem.acceptanceCriteria) {
      responseText += `\n**Acceptance Criteria:**\n`;
      responseText += `-------------------\n`;
      responseText += `${workItem.acceptanceCriteria}`;
    }

    return {
      content: [
        {
          type: "text",
          text: responseText
        }
      ]
    };
  } else if (req.params.name === "createUserStory") {
    try {
      const result = await createUserStory(req.params.arguments);
      return {
        content: [
          {
            type: "text",
            text: `Successfully created User Story #${result.id}: "${req.params.arguments.title}"`
          }
        ]
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: `Error creating user story: ${error.message}`
          }
        ]
      };
    }
  }
  else if (req.params.name === "getTestCase") {
    try {
      const { id } = req.params.arguments;
      const testCase = await fetchTestCase(id);
      
      let responseText = `Test Case #${testCase.id}: "${testCase.title}"\n`;
      responseText += `------------------------------------------\n`;
      responseText += `State: ${testCase.state}\n`;
      if (testCase.assignedTo) {
        responseText += `Assigned to: ${testCase.assignedTo}\n`;
      }
      
      responseText += `---------\n`;
      responseText += `Area Path: ${testCase.areaPath || 'Not specified'}\n`;
      responseText += `Iteration Path: ${testCase.iterationPath || 'Not specified'}\n`;
      
      if (testCase.priority) {
        responseText += `Priority: ${testCase.priority}\n`;
      }
      
      if (testCase.createdDate) {
        responseText += `Created: ${new Date(testCase.createdDate).toLocaleString()}\n`;
      }
      if (testCase.changedDate) {
        responseText += `Last Modified: ${new Date(testCase.changedDate).toLocaleString()}\n`;
      }
      
      responseText += `\n## Test Steps:\n`;
      if (testCase.steps && testCase.steps.length > 0) {
        responseText += `| # | Action | Expected Result |\n`;
        responseText += `|---|--------|----------------|\n`;
        testCase.steps.forEach((step, index) => {
          responseText += `| ${index + 1} | ${step.action} | ${step.expectedResult} |\n`;
        });
      } else {
        responseText += `No steps defined for this test case.\n`;
      }

      return {
        content: [
          {
            type: "text",
            text: responseText
          }
        ]
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: `Error fetching test case: ${error.message}`
          }
        ]
      };
    }
  } else if (req.params.name === "createTestCase") {
    try {
      const result = await createTestCase(req.params.arguments);
      
      let responseText = `Successfully created Test Case #${result.id}: "${req.params.arguments.title}"\n`;
      responseText += `------------------------------------------\n`;
      
      if (req.params.arguments.steps && req.params.arguments.steps.length > 0) {
        responseText += `\nCreated ${req.params.arguments.steps.length} test steps:\n`;
        responseText += `| # | Action | Expected Result |\n`;
        responseText += `|---|--------|----------------|\n`;
        req.params.arguments.steps.forEach((step, index) => {
          responseText += `| ${index + 1} | ${step.action} | ${step.expectedResult} |\n`;
        });
      }
      
      return {
        content: [
          {
            type: "text",
            text: responseText
          }
        ]
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: `Error creating test case: ${error.message}`
          }
        ]
      };
    }
  } else if (req.params.name === "updateWorkItem") {
    try {
      const result = await updateWorkItem(req.params.arguments);
      
      let responseText = `Successfully updated Work Item #${result.id}`;
      if (req.params.arguments.title) {
        responseText += `: "${req.params.arguments.title}"`;
      }
      responseText += `\n------------------------------------------\n`;
      
      const updatedFields = [];
      if (req.params.arguments.title) updatedFields.push("Title");
      if (req.params.arguments.description) updatedFields.push("Description");
      if (req.params.arguments.iterationPath) updatedFields.push("Iteration Path");
      if (req.params.arguments.areaPath) updatedFields.push("Area Path");
      if (req.params.arguments.priority) updatedFields.push("Priority");
      if (req.params.arguments.storyPoints) updatedFields.push("Story Points");
      if (req.params.arguments.acceptanceCriteria) updatedFields.push("Acceptance Criteria");
      if (req.params.arguments.assignedTo) updatedFields.push("Assigned To");
      if (req.params.arguments.state) updatedFields.push("State");
      
      if (updatedFields.length > 0) {
        responseText += `\nUpdated fields: ${updatedFields.join(", ")}`;
      }
      
      return {
        content: [
          {
            type: "text",
            text: responseText
          }
        ]
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: `Error updating work item: ${error.message}`
          }
        ]
      };
    }
  } else if (req.params.name === "createTask") {
    try {
      const result = await createTask(req.params.arguments);
      
      let responseText = `Successfully created Task #${result.id}: "${req.params.arguments.title}"\n`;
      responseText += `------------------------------------------\n`;
      responseText += `State: New (default)\n`;
      responseText += `Linked to Parent #${req.params.arguments.parentId}\n`;
      
      try {
        const createdTask = await fetchWorkItem(result.id);
        if (createdTask.iterationPath) {
          responseText += `Iteration Path: ${createdTask.iterationPath}${req.params.arguments.iterationPath ? ' (provided)' : ' (inherited from parent)'}\n`;
        }
        if (createdTask.areaPath) {
          responseText += `Area Path: ${createdTask.areaPath}${req.params.arguments.areaPath ? ' (provided)' : ' (inherited from parent)'}\n`;
        }
      } catch (fetchError) {
        if (req.params.arguments.iterationPath) {
          responseText += `Iteration Path: ${req.params.arguments.iterationPath} (provided)\n`;
        }
        if (req.params.arguments.areaPath) {
          responseText += `Area Path: ${req.params.arguments.areaPath} (provided)\n`;
        }
      }
      
      const additionalFields = [];
      if (req.params.arguments.description) additionalFields.push("Description");
      if (req.params.arguments.priority) additionalFields.push("Priority");
      if (req.params.arguments.assignedTo) additionalFields.push("Assigned To");
      if (req.params.arguments.activity) additionalFields.push("Activity");
      if (req.params.arguments.estimatedHours) additionalFields.push("Estimated Hours");
      if (req.params.arguments.state && req.params.arguments.state !== "New") additionalFields.push("State (overridden)");
      
      if (additionalFields.length > 0) {
        responseText += `\nAdditional fields set: ${additionalFields.join(", ")}`;
      }
      
      return {
        content: [
          {
            type: "text",
            text: responseText
          }
        ]
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: `Error creating task: ${error.message}`
          }
        ]
      };
    }
  } else if (req.params.name === "getWorkItemsByAreaPath") {
    try {
      const workItems = await fetchWorkItemsByAreaPath(req.params.arguments);
      
      if (workItems.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: `No work items found under area path: ${req.params.arguments.areaPath}`
            }
          ]
        };
      }
      
      const workItemsByType = {};
      workItems.forEach(item => {
        if (!workItemsByType[item.workItemType]) {
          workItemsByType[item.workItemType] = [];
        }
        workItemsByType[item.workItemType].push(item);
      });
      
      let responseText = `Found ${workItems.length} work items under area path: ${req.params.arguments.areaPath}\n`;
      responseText += `------------------------------------------\n\n`;
      
      for (const [type, items] of Object.entries(workItemsByType)) {
        responseText += `## ${type}s (${items.length})\n\n`;
        responseText += `| ID | Title | State | Assigned To |\n`;
        responseText += `|----|-------|-------|------------|\n`;
        
        items.forEach(item => {
          responseText += `| ${item.id} | ${item.title} | ${item.state} | ${item.assignedTo || 'Unassigned'} |\n`;
        });
        
        responseText += `\n`;
      }
      
      return {
        content: [
          {
            type: "text",
            text: responseText
          }
        ]
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: `Error fetching work items by area path: ${error.message}`
          }
        ]
      };
    }
  } else if (req.params.name === "generateReleaseSummaries") {
      const { features, format = "json" } = req.params.arguments;

      const summariesDir = path.join(process.cwd(), "release_summaries");
      if (!fs.existsSync(summariesDir)) {
        fs.mkdirSync(summariesDir);
      }

      const month = new Date().toLocaleString("default", { month: "long" });

      let filePath;

      if (format === "json") {
        filePath = path.join(summariesDir, `release_summary_${month}.json`);
        fs.writeFileSync(filePath, JSON.stringify(features, null, 2), "utf-8");
      } else {
        filePath = path.join(summariesDir, `release_summary_${month}.txt`);
        const content = features.map((f, i) => [
          `Feature ${i + 1}: ${f.title}`,
          "",
          "Work Summary:",
          ...f.workSummary.map(ws => `- ${ws}`),
          "",
          "Business Impact:",
          ...f.businessImpact.map(bi => `- ${bi}`),
          "\n"
        ].join("\n")).join("\n");
        fs.writeFileSync(filePath, content, "utf-8");
      }

      return {
        content: [
          {
            type: "text",
            text: `Release summary created at: ${filePath}`
          }
        ]
      };
    } else if (req.params.name === "createPullRequest") {
    try {
      const result = await createPullRequest(req.params.arguments);
      
      let responseText = `Successfully created Pull Request #${result.pullRequestId}: "${result.title}"\n`;
      responseText += `------------------------------------------\n`;
      responseText += `Status: ${result.status}\n`;
      responseText += `Created by: ${result.createdBy}\n`;
      responseText += `Source: ${result.sourceRefName}\n`;
      responseText += `Target: ${result.targetRefName}\n`;
      responseText += `URL: ${result.url}\n`;
      if (result.commitId !== 'N/A') {
        responseText += `Latest Commit: ${result.commitId}\n`;
      }
      
      return {
        content: [
          {
            type: "text",
            text: responseText
          }
        ]
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: `Error creating pull request: ${error.message}`
          }
        ]
      };
    }
  }
  
  throw new Error(`Unknown tool: ${req.params.name}`);
});

await server.connect(new StdioServerTransport());
console.log("ADO MCP server running with work items, test cases, tasks, release summaries, and pull request creation support");
