import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema
} from "@modelcontextprotocol/sdk/types.js";
import fetch from "node-fetch";


const ADO_ORG = process.env.ADO_ORG;
const ADO_PROJECT = process.env.ADO_PROJECT;
const ADO_PAT = process.env.ADO_PAT;
const ADO_API_VERSION = "7.0";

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
      "value": `${ADO_PROJECT}\\${params.iterationPath}`
    });
  }
  
  if (params.areaPath) {
    operations.push({
      "op": "add",
      "path": "/fields/System.AreaPath",
      "value": params.areaPath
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
      "value": `${ADO_PROJECT}\\${params.iterationPath}`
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
  
  if (params.state) {
    operations.push({
      "op": "add",
      "path": "/fields/System.State",
      "value": params.state
    });
  } else {
    operations.push({
      "op": "add",
      "path": "/fields/System.State",
      "value": "To Do"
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
      description: "Create a new task linked to a parent user story in Azure DevOps",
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
    }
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
      responseText += `Linked to Parent #${req.params.arguments.parentId}\n`;
      
      const setFields = ["Title"];
      if (req.params.arguments.description) setFields.push("Description");
      if (req.params.arguments.iterationPath) setFields.push("Iteration Path");
      if (req.params.arguments.areaPath) setFields.push("Area Path");
      if (req.params.arguments.priority) setFields.push("Priority");
      if (req.params.arguments.assignedTo) setFields.push("Assigned To");
      if (req.params.arguments.activity) setFields.push("Activity");
      if (req.params.arguments.estimatedHours) setFields.push("Estimated Hours");
      if (req.params.arguments.state) setFields.push("State");
      
      if (setFields.length > 0) {
        responseText += `\nSet fields: ${setFields.join(", ")}`;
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
  }
  
  throw new Error(`Unknown tool: ${req.params.name}`);
});

await server.connect(new StdioServerTransport());
console.log("ADO MCP server running with test case and task creation support added");
